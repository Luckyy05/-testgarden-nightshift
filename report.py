"""Compile a portable report from real events. Never infer a passing cloud gate."""
from collections import Counter
from datetime import datetime, timedelta, timezone
from html import escape
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json
import os
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
DATA = ROOT / ".testgarden"
OUT = DATA / "release"
IST = timezone(timedelta(hours=5, minutes=30))


def read(file):
    data = file.read_bytes()
    return [json.loads(s) for s in data.split(b"\n")[:-1] if s]


def timestamp(raw):
    return datetime.fromisoformat(raw.replace("Z", "+00:00")).astimezone(IST).strftime("%d %b %H:%M:%S")


def audit(records):
    if not records or records[0]["event"] != "start":
        raise ValueError("Missing campaign start")
    plans = {}
    verified = []
    prior = 0
    for row in records:
        if row["event"] == "plan":
            plans[row["seed"]] = row
        if row["event"] != "verified":
            continue
        plan = plans.get(row["seed"])
        if not plan or any(plan[k] != row[k] for k in ("operator", "cases")):
            raise ValueError("Broken handoff")
        if row["seed"] != len(verified) or row["activeMs"] <= prior:
            raise ValueError("Duplicate, missing or out-of-order result")
        prior = row["activeMs"]
        verified.append(row)
    finished = records[-1]["event"] == "complete"
    elapsed = (datetime.fromisoformat(records[-1]["time"].replace("Z", "+00:00")) -
               datetime.fromisoformat(records[0]["time"].replace("Z", "+00:00"))).total_seconds()
    if finished and (prior < 21600000 or elapsed < 21600 or records[-1]["batches"] != len(verified)):
        raise ValueError("Invalid completion record")
    return verified, prior, finished


def build():
    OUT.mkdir(exist_ok=True)
    probes = DATA / "probes/run.jsonl"
    shift = DATA / "shift/events.jsonl"
    log, runs = read(probes), read(shift)
    batches, ms, complete = audit(log)
    recovery = max(DATA.glob("recovery-*/recovery.json"), key=lambda p:p.stat().st_mtime)
    proof = json.loads(recovery.read_text())
    trace = recovery.parent / "runs/m3-evidence.jsonl"
    if proof["saved"] != proof["skipped"] or proof["repeated"] or proof["verified"] != 12:
        raise ValueError("Recovery proof inconsistent")
    results = [r for r in runs if r["event"] == "result" and r["index"]]
    usable = [r for r in results if r["valid"] and r["baseline"] in [0,1]]
    extra = [r for r in usable if r["baseline"] == 0 and r["hits"]]
    survivors = [r for r in usable if r["baseline"] == 0 and not r["hits"]]
    counts = Counter()
    for b in batches:
        counts[b["operator"]] += b["cases"]
    total = sum(counts.values())
    misses = sum(b["mismatches"] for b in batches)
    hours, rem = divmod(ms//1000, 3600)
    status = "Complete" if complete else "Partial snapshot"
    grid = "".join(f'<div class="{("exception" if r not in usable else "gain" if r in extra else "open" if r in survivors else "base")}">{r["index"]:02}</div>' for r in results)
    rows = "".join(f'<tr><td>{escape(r["job"])}</td><td>{["Passed","Failed"][r["baseline"]] if r["baseline"] in (0,1) else "Error"}</td><td>{escape(", ".join(r["hits"])) or "None"}</td><td>{"Review" if r not in usable else "Additional catch" if r in extra else "Survived" if r in survivors else "Baseline caught"}</td></tr>' for r in results)
    summary = dict(status=status, lastEvent=log[-1]["time"], activeSeconds=ms/1000,
                   comparisons=total, mismatches=misses, mutations=len(results),
                   extraCatches=len(extra), survivors=len(survivors), inconclusive=len(results)-len(usable))
    html = f"""<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>TestGarden | Morning report</title>
<style>
*{{box-sizing:border-box}}body{{background:#f6f6ef;color:#142d29;margin:0;font:17px/1.55 'Segoe UI',sans-serif}}
main{{max-width:1040px;margin:auto;padding:5vw}}header,.stats,.grid{{display:flex;flex-wrap:wrap;gap:8px}}header{{justify-content:space-between;border-bottom:2px solid;padding-bottom:15px}}
small,header,.grid{{font:600 13px/1.6 Consolas,monospace;letter-spacing:.04em}}h1{{font:normal clamp(38px,6vw,72px)/1.06 Georgia;margin:45px 0 12px;letter-spacing:-.04em}}h2{{font:normal 32px Georgia;margin:42px 0 10px}}p{{max-width:75ch}}
.stats div{{flex:1 1 200px;background:#123d34;color:white;padding:20px}}strong{{display:block;font:normal 34px Georgia;color:#d0f394}}
.grid div{{width:36px;text-align:center;padding:8px 0}}.gain{{background:#a6df88}}.base{{background:#c8d7d2}}.open{{background:#ffcd80}}.exception{{background:#ffa094}}
table{{border-collapse:collapse;width:100%;font-size:14px}}th,td{{padding:10px;text-align:left;border-bottom:1px solid #bccfc6}}section{{overflow:auto}}footer{{margin-top:40px;border-top:1px solid;padding-top:16px}}@media print{{tr{{break-inside:avoid}}}}
</style><main><header><b>TESTGARDEN / NIGHT SHIFT</b><span>{status.upper()} · {timestamp(log[-1]["time"])} IST</span></header>
<h1>Which bugs slipped past<br>the original tests?</h1>
<p>The generated suite caught <b>{len(extra)} additional mutations</b> across {len(usable)} comparable experiments. {len(survivors)} passed both suites. Review those first for missing assertions or equivalent code.</p>
<div class=stats><div><small>ACTIVE PROBE TIME</small><strong>{hours:02}:{rem//60:02}:{rem%60:02}</strong></div><div><small>RANGE CHECKS</small><strong>{total:,}</strong></div><div><small>DISAGREEMENTS</small><strong>{misses:,}</strong></div></div>
<h2>Where the tests helped</h2><p>Each isolated copy changes one condition. The 11 baseline tests and 106 pre-generated tests run separately. {len(results)} of 67 mutations have results. {len(results)-len(usable)} are inconclusive.</p>
<div class=grid>{grid}</div><p><small>GREEN / additional catch &nbsp; GREY / baseline caught &nbsp; AMBER / survived &nbsp; RED / review</small></p>
<h2>Crash recovery</h2><p>Stopped child {proof["pid"]} at {timestamp(proof["stopped"])} IST after {len(proof["saved"])} completed modules. Omega skipped {escape(", ".join(proof["skipped"]))} on restart and verified all 12. No completed module ran twice.</p>
<h2>Independent range checks</h2><p>Since {timestamp(log[0]["time"])} IST, Scout has selected boundary cases and Verifier has compared SemVerLite with an independent numeric oracle. The two Omega agents use deterministic local policies. Counts include repeated values across seeds. The separate mutation schedule includes idle time.</p>
<p>{" · ".join(f"<b>{escape(op)}</b> {count:,}" for op,count in counts.items())}</p>
<h2>Mutation ledger</h2><section><table><thead><tr><th>Module / line / change / ID</th><th>Baseline</th><th>Detecting modules</th><th>Outcome</th></tr></thead><tbody>{rows}</tbody></table></section>
<footer>Before release, verify the SonarQube Cloud gate on the submitted main commit. Local tests alone cannot establish that result.</footer></main></html>"""
    (OUT/"morning.html").write_text(html, encoding="utf8")
    (OUT/"summary.json").write_text(json.dumps(summary,indent=2))
    with ZipFile(OUT/"evidence.tmp","w",ZIP_DEFLATED) as z:
        for file, data in ((probes,log),(shift,runs)):
            z.writestr(str(file.relative_to(DATA)).replace(os.sep,"/"),b"".join(file.read_bytes().splitlines(keepends=True)[:len(data)]))
        for file in [trace,recovery,OUT/"morning.html",OUT/"summary.json"]:
            z.write(file,file.relative_to(DATA))
        for r in runs:
            if r["event"] == "result":
                folder = DATA/"shift"/f"job-{r['index']:03}"
                for name in ["omega.txt","runs/m3-evidence.jsonl"]:
                    z.write(folder/name,(folder/name).relative_to(DATA))
    (OUT/"evidence.tmp").replace(OUT/"evidence.zip")
    print(json.dumps(summary))
    return complete and runs[-1]["event"] == "complete"


if __name__ == "__main__":
    import time
    while not build() and "--watch" in sys.argv:
        time.sleep(120)
