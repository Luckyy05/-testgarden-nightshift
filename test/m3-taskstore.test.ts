import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { M3TaskStore, isTerminalStatus } from "../src/m3/taskStore.js";
import type { TaskStatus, TerminalTaskStatus, VerificationCategory, VerificationOutcome } from "../src/m3/types.js";

function newStore(): M3TaskStore {
  return new M3TaskStore(mkdtempSync(join(tmpdir(), "tg-m3-store-")));
}

function outcome(
  taskId: string,
  status: TerminalTaskStatus,
  category: VerificationCategory,
): VerificationOutcome {
  return {
    taskId,
    status,
    category,
    exitCode: status === "verified" ? 0 : 1,
    passed: status === "verified" ? 3 : 0,
    failed: status === "failed" ? 1 : 0,
    errors: 0,
    elapsedMs: 42,
    detail: "test detail",
    verifiedAt: new Date().toISOString(),
  };
}

test("isTerminalStatus classifies the lifecycle correctly", () => {
  const terminal: TaskStatus[] = ["verified", "failed", "rejected", "timeout", "error"];
  const nonTerminal: TaskStatus[] = ["pending", "verifying"];
  for (const status of terminal) assert.equal(isTerminalStatus(status), true, status);
  for (const status of nonTerminal) assert.equal(isTerminalStatus(status), false, status);
});

test("save/load round-trips a task record", () => {
  const store = newStore();
  const record = {
    taskId: "tg-0001",
    status: "verified" as TaskStatus,
    attempts: 1,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    outcome: outcome("tg-0001", "verified", "passed"),
  };
  store.save(record);
  assert.deepEqual(store.load("tg-0001"), record);
  assert.equal(store.load("tg-9999"), undefined);
});

test("needsRun: absent and verifying are runnable; terminal statuses are not", () => {
  const store = newStore();
  assert.equal(store.needsRun("tg-0001"), true, "absent task needs run");
  store.markVerifying("tg-0001", 1);
  assert.equal(store.needsRun("tg-0001"), true, "orphaned verifying task is re-run");
  store.complete("tg-0001", 1, "verified", outcome("tg-0001", "verified", "passed"));
  assert.equal(store.needsRun("tg-0001"), false, "verified task is not re-run");
  store.complete("tg-0002", 1, "rejected", outcome("tg-0002", "rejected", "duplicate"));
  assert.equal(store.needsRun("tg-0002"), false, "rejected task is not re-run");
});

test("a fresh store instance reads persisted records (restart recovery)", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "tg-m3-recovery-"));
  const first = new M3TaskStore(dataDir);
  first.complete("tg-0001", 2, "failed", outcome("tg-0001", "failed", "assertion"));
  // Simulate a process restart: a new store over the same directory.
  const restarted = new M3TaskStore(dataDir);
  assert.equal(restarted.needsRun("tg-0001"), false, "terminal task survives restart");
  assert.equal(restarted.load("tg-0001")?.status, "failed");
  assert.equal(restarted.load("tg-0001")?.attempts, 2);
});

test("attempts and startedAt are tracked across markVerifying/complete", () => {
  const store = newStore();
  assert.equal(store.attempts("tg-0001"), 0);
  store.markVerifying("tg-0001", 1);
  assert.equal(store.attempts("tg-0001"), 1);
  const firstStart = store.load("tg-0001")?.startedAt;
  store.markVerifying("tg-0001", 2);
  assert.equal(store.attempts("tg-0001"), 2);
  assert.equal(store.load("tg-0001")?.startedAt, firstStart, "startedAt is preserved");
  store.complete("tg-0001", 2, "timeout", outcome("tg-0001", "timeout", "timeout"));
  assert.equal(store.load("tg-0001")?.status, "timeout");
});

test("list returns sorted records", () => {
  const store = newStore();
  store.complete("tg-0003", 1, "verified", outcome("tg-0003", "verified", "passed"));
  store.complete("tg-0001", 1, "verified", outcome("tg-0001", "verified", "passed"));
  store.complete("tg-0002", 1, "failed", outcome("tg-0002", "failed", "assertion"));
  assert.deepEqual(
    store.list().map((record) => record.taskId),
    ["tg-0001", "tg-0002", "tg-0003"],
  );
});