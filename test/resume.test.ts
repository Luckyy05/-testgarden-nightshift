import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeResume, executeRun } from "../src/service.js";
import { DurableRunStore, countExecutionsByTask, readExecutionRecords } from "../src/store.js";

test("drain interrupts the run; resume completes without repeating completed tasks", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "testgarden-resume-"));
  const execFile = join(dataDir, "logs", "task-executions.jsonl");

  // Phase 1: start the run and drain it cleanly after the first superstep checkpoint.
  const first = await executeRun({ dataDir, drainAfterSuperstep: 1 });
  assert.equal(first.status, "waiting");

  // The drained run reports the drain in its waiting output.
  const waiting = first.output as { waiting?: { drained?: boolean } };
  assert.equal(waiting.waiting?.drained, true);

  // The durable state holds the checkpoint the resume continues from.
  const store = new DurableRunStore(dataDir);
  const saved = store.load(first.lineageId);
  assert.ok(saved);
  assert.equal(saved.status, "waiting");
  assert.ok(saved.checkpoints.length >= 1);

  // Phase 2: resume in a fresh runner (simulating a restarted process).
  const second = await executeResume({ dataDir });
  assert.equal(second.status, "succeeded");

  // No completed task repeated: each ran exactly once across both phases.
  const counts = countExecutionsByTask(readExecutionRecords(execFile));
  assert.equal(counts["collect_results"], 1);
  assert.equal(counts["analyze_results"], 1);
  assert.equal(counts["render_report"], 1);

  // The resumed line carries the earlier history and each node appears exactly once.
  const final = store.load(first.lineageId);
  assert.ok(final);
  assert.equal(final.status, "succeeded");
  assert.equal(final.lineage.length, 2);
  assert.deepStrictEqual(
    final.steps.map((step) => step.nodeId),
    ["start", "collect", "analyze", "report", "finish"],
  );
});