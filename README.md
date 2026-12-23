# TestGarden

Would a green test suite notice a broken version constraint? TestGarden tries to break an isolated copy of a Python package, compares the original tests with generated tests, and records the exact cases worth reviewing.

## Quick start

Use Node.js 24, npm, Python 3.11+ and pytest. Run commands from the repository root in PowerShell. The Python executable should be on PATH as python.

```powershell
npm ci
python -m pip install pytest
npm test
python -m pytest target/tests -q
python -m pytest target/generated_tests -q
node dist/src/m3/cli.js run --data-dir .testgarden/quick
node crew.mjs --smoke
python recovery.py
```

The unchanged target should verify all 12 modules. These modules contain 106 pre-generated cases in addition to 11 baseline tests. Use a fresh data directory after editing an artifact. Reusing a directory intentionally skips terminal results.

## How it works

1. **Scout** uses the previous batch outcome and a rotating operator schedule to select boundaries. Its Omega tool hands Verifier a seed, operator and batch size.
2. **Verifier** calls a Python oracle through a second Omega agent. It compares SemVerLite with numeric tuple rules on partial ranges, zero components, build metadata and alternatives. Replay any batch with `python probe.py 0 "^" 100000`. The oracle covers numeric ranges. The separate pytest suite checks prerelease behavior.
3. **Mutation testing** flips one condition or boolean operator in a disposable copy. The original suite runs first. Omega's M3 workflow validates artifacts, runs each module and records per-task decisions. A failure here can be a successful detection. A survivor needs review because some changes are equivalent.
4. **Recovery** kills only the demo's child Node process after three saved results, then launches a new process against the same store. The harness fails if any completed module starts again, or if any of 12 results is missing or repeated.

Tirion Desktop helped develop the workflow. The continuous crew uses Omega's runAgent with explicit deterministic local providers. It requires no external model or API key. The optional Tirion CLI worker has separate wiring tests. These local campaigns do not claim live LLM generation. See [M3 integration notes](docs/M3.md).

## Run the shift

Start the following in separate terminals from the same checkout after building. Keep one writer per campaign. Avoid changing inputs until both campaigns finish.

```powershell
node crew.mjs
python shift.py
```

The continuous run counts 21,660,000 milliseconds of batch work, excluding downtime between processes. Each seed generates 100,000 comparisons, including repeated values. The mutation campaign schedules 67 changes and one control across six hours and one minute to limit load. Its elapsed time includes gaps. The independent continuous log is the active-work record.

Restart the same command to recover. Completed runs require a fresh directory. Archive the relevant folder under `.testgarden` before starting over. The campaign checksums protect against mixing different inputs across restarts. Never edit recorded results to make a run appear complete.

After recovery evidence and the first campaign records exist, run the following.

```powershell
python report.py --watch
```

Open `.testgarden/release/morning.html`. The report refreshes on disk every two minutes until both campaigns end. Reload the page to see new results. The adjacent evidence.zip contains the raw crew journal, mutation outcomes, module traces, recovery proof and summary. Run `python report.py` for one snapshot. An unfinished snapshot is labelled partial. Check the attached summary and timestamps before sharing.

For a Windows-only replay of the recorded development run, use `powershell.exe -NoProfile -File .\demo.ps1` followed by `python encode_demo.py` after the first detected mutation and at least four boundary batches. This creates a silent MP4 under the release folder. The replay is a companion to live Tirion footage.

## Trust boundaries

Only run reviewed Python tests. Test copies isolate file changes but do not sandbox untrusted code. Do not commit local credentials, runtime stores or raw diagnostic dumps. Verify the [SonarQube Cloud gate](https://sonarcloud.io/dashboard?id=Luckyy05_testgarden-nightshift&branch=main) on the exact submitted commit. A passing local suite cannot establish that gate.
## SonarQube feedback

Run `node dist/src/m4/cli.js main (git rev-parse HEAD)` in PowerShell after a build. The CLI reads the latest analysis for the branch and requires its full revision to match the requested SHA before it asks for the gate by analysis ID. It uses the fixed SonarQube Cloud host and an optional SONAR_TOKEN from the environment. Redirects are refused. The CLI prints failing metric names when available.

| Exit | Meaning |
| --- | --- |
| 0 | PASS for the specified branch analysis and revision |
| 1 | FAIL for the specified analysis |
| 2 | UNKNOWN, including stale revisions, missing access, unsupported API fields and connectivity problems |

The adapter is fixture tested. Verify the live [analysis history](https://sonarcloud.io/web_api/api/project_analyses/search) and [quality gate](https://sonarcloud.io/web_api/api/qualitygates/project_status) contracts before relying on it for release. Treat UNKNOWN as a release blocker.

## Development and hackathon status

Tirion Desktop was the coding agent for milestones M1 through M3 and the M5 recovery test. ChatGPT/Codex coordinated development, implemented the continuous boundary and mutation campaigns, added the quality feedback adapter, assembled submission evidence, and independently verified the tests. Omega runs the workflow and two local policy agents. The optional live Tirion CLI worker was wiring-tested with stubs; a live provider run was blocked by credential availability.

On 23 December 2026 the morning campaign was interrupted by a loss of laptop connectivity. It resumed from durable checkpoints that evening. The cumulative active-time counter excludes downtime, but **does not establish six consecutive unattended hours during the hackathon**. The run report retains the start and resume timestamps. The recovery replay is an evidence summary, not a recording of the live Tirion development session.
