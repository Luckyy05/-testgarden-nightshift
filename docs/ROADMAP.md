# TestGarden NightShift — Roadmap

Autonomous test generation and verification using Tirion and Omega.

Work proceeds one milestone at a time on the `feature/initial-setup` branch. Each
milestone is verified (build + tests) and committed locally before the next one
starts; nothing is pushed or merged without an explicit request.

| Milestone | Scope | Status |
|---|---|---|
| M1 | Service and persistence foundation | Complete |
| M2 | SemVerLite target and baseline tests | Complete |
| M3 | Autonomous test generation and Omega integration | Implemented (this milestone) |
| M4 | SonarQube Cloud analysis and automated quality feedback | Pending |
| M5 | End-to-end integration and interruption recovery validation | Pending |
| M6 | Six-hour autonomous execution and evidence collection | Pending |
| M7 | Demo, documentation and hackathon submission | Pending |

## Milestone detail

### M1 — Service and persistence foundation (Complete)

A minimal TypeScript Node.js Omega workflow with deterministic tasks, durable
checkpoint/resume, and timestamped logs (commits `35d876d`, resume fix
`6bc1bed`). An Omega `AgentWorkflowRunner` orchestrates deterministic tool
steps; durable run state and evidence are written atomically under the data
directory, and completed work is not repeated after interruption or restart.

### M2 — SemVerLite target and baseline tests (Complete)

An original, dependency-free Python package `target/semverlite` — strict
Semantic Versioning 2.0.0 parsing/ordering plus an original caret/tilde/
comparison constraint subset — with a deliberately partial pytest baseline
(11 tests). The untested behavior is the material M3's Scout is meant to
discover (commit `821db97`).

### M3 — Autonomous test generation and Omega integration (this milestone)

A test-generation and verification workflow that Omega orchestrates and that
runs against the SemVerLite target:

- a structured **task catalog** (unique IDs, descriptions, priorities,
  acceptance criteria) derived from real SemVerLite coverage gaps;
- a **task-dispatch interface** with a supported artifact-backed adapter;
- **real pytest verification** that captures exit codes, counts, and classifies
  assertion / collection / infrastructure failures and timeouts;
- **per-task durable persistence and recovery** reusing the M1 mechanism, so
  completed tasks are not repeated after interruption or restart;
- **timestamped execution evidence** under `runs/`;
- An **Omega→Tirion CLI worker** (`src/m3/tirionWorker.ts`): dispatches a task
  to the headless Tirion CLI through Omega's `CommandSubagentRunner` via a
  stdin→`--prompt` bridge — wiring-tested against a stub, with live end-to-end
  dispatch deferred to the user's environment.

**Integration status.** The default workflow is artifact-backed (real pytest,
verified here). The Tirion CLI worker is implemented and wiring-tested, but
**live Omega→Tirion dispatch could not be verified in the lead's sandbox**
(nested headless Tirion cannot start there: read-only state dir, unadmitted
provider profile, no AF_UNIX ask transport) — it is deferred to the user's
environment. The A2A route remains blocked (needs a Tirion A2A endpoint +
credentials, neither available). See [`M3.md`](./M3.md) for the precise status
across the three execution modes.

### M4 — SonarQube Cloud analysis and automated quality feedback (Pending)

### M5 — End-to-end integration and interruption recovery validation (Pending)

### M6 — Six-hour autonomous execution and evidence collection (Pending)

### M7 — Demo, documentation and hackathon submission (Pending)