"""Interrupt only the child we launch and verify durable recovery."""
import datetime
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time

root = Path(__file__).resolve().parent
base = root / ".testgarden"
base.mkdir(exist_ok=True)
folder = Path(tempfile.mkdtemp(prefix="recovery-", dir=base))
evidence = folder / "runs/m3-evidence.jsonl"
args = ["node", "dist/src/m3/cli.js", "run", "--python", sys.executable,
        "--data-dir", str(folder)]


def events():
    lines = evidence.read_bytes().split(b"\n")[:-1] if evidence.exists() else []
    return [json.loads(line) for line in lines]


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


if __name__ == "__main__":
    print(folder, flush=True)
    proc = subprocess.Popen(args, cwd=root)
    deadline = time.monotonic() + 120
    try:
        while proc.poll() is None and time.monotonic() < deadline:
            rows = events()
            if sum(row["event"] == "verification.result" for row in rows) >= 3:
                break
            time.sleep(.025)
        check(proc.poll() is None and time.monotonic() < deadline, "No interruption point")
        proc.kill()
        proc.wait(timeout=10)
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
    stop = now()
    before = events()
    saved = {row["taskId"] for row in before if row["event"] == "verification.result"}
    check(0 < len(saved) < 12, "Not a partial run")
    print(stop, "Stopped child", proc.pid, "saved", sorted(saved), flush=True)
    resume = now()
    subprocess.run(args, cwd=root, timeout=300, check=True)
    after = events()[len(before):]
    skipped = {r["taskId"] for r in after if r["event"] == "task.skipped"}
    repeated = {r["taskId"] for r in after if r["event"] == "task.started"} & saved
    results = [r for r in events() if r["event"] == "verification.result"]
    check(skipped == saved and not repeated, "Checkpoint replayed or missing")
    check(len(results) == len({r["taskId"] for r in results}) == 12
          and all(r["status"] == "verified" for r in results), "Missing or repeated result")
    report = dict(stopped=stop, pid=proc.pid, exit=proc.returncode, resumed=resume,
                  completed=now(), saved=sorted(saved), skipped=sorted(skipped),
                  repeated=sorted(repeated), verified=len(results))
    (folder / "recovery.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report))
