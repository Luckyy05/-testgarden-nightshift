import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { M3TaskStore } from "../src/m3/taskStore.js";
import { readEvidence } from "../src/m3/evidence.js";

/**
 * M5 — Recovery validation: a real child-process interruption and resume.
 *
 * This is an ARTIFACT-BACKED test: it drives the M3 workflow (which verifies the
 * 12 committed pytest artifacts against SemVerLite) by launching the real CLI as a
 * child process. It does NOT use live Tirion test generation.
 *
 * Scenario (Windows-compatible, repeatable, isolated):
 *  1. Launch `node dist/src/m3/cli.js run --data-dir <isolated temp dir>`.
 *  2. Stop ONLY that child once task 1 is verified and task 2 has started.
 *  3. Restart the CLI over the same data dir.
 *  4. Assert the restart skips the completed task (attempts NOT incremented),
 *     retries the interrupted task, verifies all 12, and emits truthful
 *     timestamped evidence.
 *
 * Bounded waits throughout; no unrelated process is terminated; old evidence is
 * never overwritten (each run uses a fresh isolated data dir).
 */

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CLI_PATH = fileURLToPath(new URL("../src/m3/cli.js", import.meta.url));
const TARGET_DIR = fileURLToPath(new URL("../../target", import.meta.url));
const ARTIFACTS_DIR = join(TARGET_DIR, "generated_tests");
const TASK_IDS = Array.from({ length: 12 }, (_, i) => `tg-${String(i + 1).padStart(4, "0")}`);
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

interface RunHandle {
  child: ChildProcess;
  stdout: string;
  stderr: string;
  exited: Promise<number | null>;
}

/** Spawn the M3 CLI as a child against an isolated data dir (absolute paths only). */
function spawnCli(dataDir: string): RunHandle {
  const child = spawn(
    process.execPath,
    [CLI_PATH, "run", "--data-dir", dataDir, "--target-dir", TARGET_DIR, "--artifacts-dir", ARTIFACTS_DIR],
    { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"] },
  );
  const exited = new Promise<number | null>((resolve) => {
    child.on("close", (code) => resolve(code));
  });
  const handle: RunHandle = { child, stdout: "", stderr: "", exited };
  child.stdout?.on("data", (chunk: Buffer) => {
    handle.stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    handle.stderr += chunk.toString();
  });
  return handle;
}

/** Poll `predicate` until true or `timeoutMs` elapses. Bounded; never hangs. */
async function waitFor(predicate: () => boolean, timeoutMs: number, intervalMs = 50): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (predicate()) return true;
    if (Date.now() >= deadline) return predicate();
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** Reject if `promise` has not settled within `timeoutMs`. */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms: ${label}`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** Terminate only a child this test launched, and only if it is still running. */
function killIfAlive(child: ChildProcess | undefined): void {
  if (child === undefined) return;
  if (child.exitCode === null && child.signalCode === null && !child.killed) {
    try {
      child.kill();
    } catch {
      // Already exited; nothing to terminate.
    }
  }
}

test("M5: child-process interruption and resume recover without repeating completed tasks", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "tg-m5-recovery-"));
  const store = new M3TaskStore(dataDir);
  const evidencePath = join(dataDir, "runs", "m3-evidence.jsonl");

  let run1: RunHandle | undefined;
  let run2: RunHandle | undefined;
  try {
    // Run 1: launch the real CLI as a child against an isolated data dir.
    run1 = spawnCli(dataDir);

    // Wait until task 1 is verified AND task 2 has started (status "verifying").
    const reached = await waitFor(() => {
      const first = store.load("tg-0001");
      const second = store.load("tg-0002");
      return first?.status === "verified" && second?.status === "verifying";
    }, 90_000);
    assert.ok(reached, "run 1 did not reach 'task 1 verified + task 2 started' within the bounded wait");

    // Pre-interruption snapshot: task 1 verified (1 attempt), task 2 verifying (1 attempt).
    assert.equal(store.load("tg-0001")?.status, "verified");
    assert.equal(store.attempts("tg-0001"), 1);
    assert.equal(store.load("tg-0002")?.status, "verifying");
    assert.equal(store.attempts("tg-0002"), 1);

    // Interrupt: stop ONLY the child this test launched.
    run1.child.kill();
    await withTimeout(run1.exited, 15_000, "run 1 child exit after kill");

    // Run 2: restart over the same data dir; recovery must skip tg-0001, retry tg-0002.
    run2 = spawnCli(dataDir);
    const exit2 = await withTimeout(run2.exited, 150_000, "run 2 (restart) exit");
    assert.equal(exit2, 0, `restart should exit 0 (allVerified);\nstdout=${run2.stdout}\nstderr=${run2.stderr}`);

    // Completed task skipped WITHOUT incrementing attempts.
    assert.equal(store.load("tg-0001")?.status, "verified");
    assert.equal(store.attempts("tg-0001"), 1, "completed task attempts must not increment after restart");
    // Interrupted task retried (attempts incremented) and verified.
    assert.equal(store.load("tg-0002")?.status, "verified");
    assert.equal(store.attempts("tg-0002"), 2, "interrupted task must be retried (attempts incremented)");
    // All 12 verified.
    for (const id of TASK_IDS) {
      assert.equal(store.load(id)?.status, "verified", `${id} should be verified after restart`);
    }

    // Truthful, timestamped evidence across both runs.
    const evidence = readEvidence(evidencePath);
    assert.ok(evidence.length > 0, "evidence log should not be empty");
    for (const event of evidence) {
      assert.match(event.timestamp, ISO_TIMESTAMP, `evidence timestamp must be ISO-8601: ${JSON.stringify(event)}`);
    }
    // tg-0001: verified exactly once (run 1), skipped on restart (never re-verified).
    const tg0001Results = evidence.filter((e) => e.event === "verification.result" && e.taskId === "tg-0001");
    assert.equal(tg0001Results.length, 1, "tg-0001 must be verified exactly once (skipped, not re-run, after restart)");
    assert.equal(tg0001Results[0].status, "verified");
    assert.ok(
      evidence.some((e) => e.event === "task.skipped" && e.taskId === "tg-0001"),
      "tg-0001 must have a task.skipped evidence event after restart",
    );
    // tg-0002: re-verified on restart with attempts=2 (the retry).
    assert.ok(
      evidence.some(
        (e) =>
          e.event === "verification.result" &&
          e.taskId === "tg-0002" &&
          e.status === "verified" &&
          e.attempts === 2,
      ),
      "tg-0002 must be re-verified with attempts=2 after the interruption",
    );
    // Every task has a verified verification.result across the two runs.
    for (const id of TASK_IDS) {
      assert.ok(
        evidence.some((e) => e.event === "verification.result" && e.taskId === id && e.status === "verified"),
        `${id} must have a verified verification.result`,
      );
    }
  } finally {
    killIfAlive(run1?.child);
    killIfAlive(run2?.child);
  }
});