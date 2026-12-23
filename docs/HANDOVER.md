# Night Shift handover

## Project summary

TestGarden asks a practical question about generated tests. Which regressions would they actually catch? Two local Omega agents explore version-range boundaries while a separate workflow injects one mutation at a time into a disposable Python package. The report separates changes already caught by the original tests, extra detections, survivors and inconclusive runs. Each batch is replayable from a seed. A crash test proves which modules were saved and skipped after restart.

## Evidence checklist

- Confirm the continuous log closes with at least 21,600,000 active milliseconds. Compare first and last UTC times. Count each verified seed once.
- Show the original Tirion Desktop session, including its actual edits and local checks. Avoid unrelated screens, credentials, private prompts and model reasoning.
- Demonstrate `python recovery.py` in a fresh directory. The harness prints the child PID and saved IDs, kills only that child and checks recovery. Show the corresponding task.skipped records.
- The generated MP4 is a replay of recorded work. Include actual Tirion footage in the final video and keep the total below three minutes.
- Only claim a green gate if the SonarQube Cloud analysis matches the submitted main commit. A green initial commit is insufficient.
- Confirm public source, evidence links, video, feedback and submission on the event portal. This document makes no publication claim.

## Feedback draft

**Tirion.** The desktop queue let us continue work across milestones. The CLI bridge needed its own handling for stdin and prompt arguments. A separate execution environment did not inherit the provider credentials. Network prompts stalled unattended work. A provider preflight that verifies credential availability without revealing secrets would have helped.

**Omega.** The tool registry and workflow runner separated catalog checks, pytest execution and reporting. Explicit task records were important for proving that a restart did not repeat completed work. A built-in example comparing workflow success with failed domain tests, including a hard process stop and restart, would make the distinction easier to learn.

## Reproduction

Use the README quick start. Run `python -m unittest test_campaign` for campaign invariants. A deliberate mutation may yield failed assertions. Inspect whether the original tests failed too before attributing any added detection to generated tests.
