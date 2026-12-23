import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DurableRunStore, countExecutionsByTask, readExecutionRecords } from "../src/store.js";

// The compiled CLI entry point, resolved relative to this test file (dist/test -> dist/src).
const cliPath = fileURLToPath(new URL("../../dist/src/index.js", import.meta.url));

interface SpawnResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function spawnAndWait(command: string, args: readonly string[]): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return predicate();
}

test("CLI run with --drain-after then resume completes each task exactly once", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "testgarden-cli-"));
  const execFile = join(dataDir, "logs", "task-executions.jsonl");

  const run = await spawnAndWait(process.execPath, [
    cliPath,
    "run",
    "--data-dir",
    dataDir,
    "--drain-after",
    "1",
  ]);
  assert.equal(run.code, 0, `run failed: ${run.stderr}`);

  const resume = await spawnAndWait(process.execPath, [cliPath, "resume", "--data-dir", dataDir]);
  assert.equal(resume.code, 0, `resume failed: ${resume.stderr}`);

  const counts = countExecutionsByTask(readExecutionRecords(execFile));
  assert.equal(counts["collect_results"], 1);
  assert.equal(counts["analyze_results"], 1);
  assert.equal(counts["render_report"], 1);

  const states = new DurableRunStore(dataDir).list();
  assert.equal(states.length, 1);
  assert.equal(states[0].status, "succeeded");
});

test("a killed run restarts to a correct, non-duplicated final state", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "testgarden-kill-"));
  const execFile = join(dataDir, "logs", "task-executions.jsonl");
  const store = new DurableRunStore(dataDir);

  const child = spawn(process.execPath, [cliPath, "run", "--data-dir", dataDir], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  // Wait until the collect task is durably checkpointed, then kill the process outright.
  const sawCollectCheckpoint = await waitFor(() =>
    store.list().some((state) => state.checkpoints.some((cp) => cp.completedNodeIds.includes("collect"))),
  30_000);
  assert.ok(sawCollectCheckpoint, "expected the collect checkpoint to appear before the kill");
  child.kill();
  await new Promise((resolve) => child.on("close", resolve));

  // Restart: resume whatever is left. The run may have finished before the kill landed, in which case
  // there is nothing to resume; both outcomes must end in a correct, non-duplicated state.
  const resume = await spawnAndWait(process.execPath, [cliPath, "resume", "--data-dir", dataDir]);
  assert.ok(
    resume.code === 0 || resume.code === 2,
    `unexpected resume exit code ${resume.code}: ${resume.stderr}`,
  );

  // The completed, checkpointed task never repeated.
  const counts = countExecutionsByTask(readExecutionRecords(execFile));
  assert.equal(counts["collect_results"], 1);

  // The final state succeeded and no node appears twice in its steps.
  const succeeded = store.list().find((state) => state.status === "succeeded");
  assert.ok(succeeded, "expected a succeeded run state after restart");
  const nodeIds = succeeded.steps.map((step) => step.nodeId);
  const unique = [...new Set(nodeIds)];
  assert.equal(unique.length, nodeIds.length, "no node should appear twice in the final steps");
  assert.deepStrictEqual(
    unique.slice().sort(),
    ["analyze", "collect", "finish", "report", "start"],
  );
});