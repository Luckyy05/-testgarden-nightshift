"""Run a paced mutation campaign on isolated copies of SemVerLite."""
import ast
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent
TARGET = ROOT / "target"
CLI = ROOT / "dist/src/m3/cli.js"


def plan():
    yield "control", None, None
    for path in sorted((TARGET / "semverlite").glob("*.py")):
        source = path.read_text(encoding="utf8")
        tree = ast.parse(source)
        for i, node in enumerate(ast.walk(tree)):
            if not isinstance(node, (ast.If, ast.BoolOp)):
                continue
            mutant = ast.parse(source)
            change = list(ast.walk(mutant))[i]
            if isinstance(change, ast.If):
                change.test = ast.UnaryOp(ast.Not(), change.test)
            else:
                change.op = ast.Or() if isinstance(change.op, ast.And) else ast.And()
            label = f"{path.stem}:{node.lineno}:{type(node).__name__}:{i}"
            yield label, path.name, ast.unparse(ast.fix_missing_locations(mutant))


def run(smoke=False):
    jobs = list(plan())
    if smoke:
        jobs = jobs[:2]
    root = ROOT / ".testgarden" / ("smoke" if smoke else "shift")
    root.mkdir(parents=True, exist_ok=True)
    journal = root / "events.jsonl"
    def log(event, **fields):
        row = dict(time=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                   event=event, **fields)
        with journal.open("a", encoding="utf8") as f:
            f.write(json.dumps(row) + "\n")
            f.flush()
            os.fsync(f.fileno())
        print(json.dumps(row), flush=True)

    previous = [json.loads(x) for x in journal.read_text().splitlines()] if journal.exists() else []
    digest = hashlib.sha256()
    for file in sorted([*TARGET.rglob("*.py"), *CLI.parent.glob("*.js"), Path(__file__)]):
        digest.update(file.relative_to(ROOT).as_posix().encode())
        digest.update(file.read_bytes())
    signature = digest.hexdigest()
    if previous and previous[0]["inputs"] != signature:
        raise SystemExit("Inputs changed. Archive this campaign before starting another.")
    done = {x["job"] for x in previous if x["event"] == "result"}
    log("resume" if previous else "start", inputs=signature, jobs=len(jobs), completed=len(done))
    start = datetime.datetime.fromisoformat(previous[0]["time"]).timestamp() if previous else time.time()
    for index, (job, filename, code) in enumerate(jobs):
        if job in done:
            continue
        if not smoke:
            time.sleep(max(0, start + index * 21660 / (len(jobs)-1) - time.time()))
        folder = root / f"job-{index:03}"
        sandbox = folder / "target"
        log("dispatch", job=job, index=index)
        shutil.copytree(TARGET, sandbox, dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache"))
        if filename:
            (sandbox / "semverlite" / filename).write_text(code, encoding="utf8")
        baseline = subprocess.run([sys.executable, "-m", "pytest", "tests", "-q"],
                                  cwd=sandbox, capture_output=True, timeout=90)
        (folder / "baseline.txt").write_bytes(baseline.stdout + baseline.stderr)
        args = ["node", str(CLI), "run", "--target-dir", str(sandbox),
                "--data-dir", str(folder), "--python", sys.executable]
        result = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, timeout=900)
        (folder / "omega.txt").write_text(result.stdout + result.stderr, encoding="utf8")
        rows = [s.strip().split() for s in result.stdout.splitlines() if s.strip().startswith("tg-")]
        hits = [row[0].rstrip(":") for row in rows if row[1] == "failed/assertion"]
        valid = len(rows) == 12 and all(row[1] in ("failed/assertion", "verified/passed") for row in rows)
        if not filename and (baseline.returncode or result.returncode or not valid):
            log("control_failed", job=job)
            raise SystemExit("Control failed, inspect job-000")
        log("result", job=job, index=index, baseline=baseline.returncode,
            valid=valid, hits=hits, verified=result.stdout.count("verified/passed"))
    log("complete", elapsedSeconds=round(time.time()-start, 2))


if __name__ == "__main__":
    run("--smoke" in sys.argv)
