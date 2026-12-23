/**
 * WIRING tests for the Omega→Tirion CLI-worker layer — with STUBBED worker
 * commands, never the real `tirion` CLI.
 *
 * Why stubs: live Omega→Tirion dispatch cannot run in the integration lead's
 * sandbox (nested headless Tirion cannot start there: read-only state dir, no
 * admitted provider profile, no AF_UNIX ask transport). Real end-to-end
 * verification is deferred to the user's own environment; these tests prove
 * the WIRING: Omega runner → bridge (task via stdin) → worker command (task
 * via a single `--prompt` argv element), result mapping, timeouts, failure
 * classification, session persistence and recovery skipping.
 *
 * The stub is a tiny CommonJS Node script written into a temp dir. The worker
 * is pointed at it with `tirionCommand: process.execPath` plus
 * `extraArgs: "<stub path>"` (the bridge places extra args first, so Node runs
 * the stub and forwards the built-in flags + `--prompt <task>` to it). Every
 * test here runs with no network and no real Tirion.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FileSubagentSessionStore } from "@future-agi/omega-core";
import {
  BRIDGE_SPAWN_FAILURE_EXIT_CODE,
  BRIDGE_SPAWN_FAILURE_MARKER,
  TIRION_TIMEOUT_EXIT_CODE,
  buildTirionArgs,
  tokenizeExtraArgs,
} from "../src/m3/tirionWorkerBridge.js";
import { TirionCliWorker } from "../src/m3/tirionWorker.js";
import type { TirionWorkerResult } from "../src/m3/tirionWorker.js";
import { M3TaskStore } from "../src/m3/taskStore.js";
import {
  buildTestGenerationPrompt,
  generateArtifactWithTirion,
} from "../src/m3/tirionGeneration.js";
import type { TestTaskDefinition, VerificationOutcome } from "../src/m3/types.js";

// --- temp-dir bookkeeping ----------------------------------------------------

const tempDirs: string[] = [];
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
process.on("exit", () => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  }
});

// SubagentSupervisor / FileSubagentSessionStore key their encrypted store with an
// omega home (`~/.omega/store.key` by default) or OMEGA_STORE_KEY. The sandbox
// blocks creating ~/.omega/store.key (private-dir permissions), so point OMEGA_HOME
// at a writable temp dir AND supply an ephemeral OMEGA_STORE_KEY — a random local
// test key, not a credential — so the session-store tests run in any environment.
// omega resolves the store key at dispatch time, so setting it here (before any
// test runs) is sufficient. Set once per file.
const omegaHome = mkdtempSync(join(tmpdir(), "tg-m3-omega-home-"));
process.env.OMEGA_HOME = omegaHome;
process.env.OMEGA_STORE_KEY = randomBytes(32).toString("base64");
tempDirs.push(omegaHome);

/** Path of the compiled bridge this test suite exercises. */
const BRIDGE_PATH = fileURLToPath(new URL("../src/m3/tirionWorkerBridge.js", import.meta.url));

// --- stub worker commands ----------------------------------------------------

interface StubOptions {
  /** When set, the stub writes {argv, stdin} JSON here for assertions. */
  recordFile?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  /** Sleep this long before finishing (for timeout tests). */
  sleepMs?: number;
  /** When set, the stub appends its task (from stdin) as one line here. */
  counterFile?: string;
}

/**
 * Write a stub worker script (CommonJS: the temp dir has no package.json).
 * It reads the whole stdin (the bridged task), optionally records argv+stdin,
 * optionally counts dispatches, writes fixed output and sets an exit code.
 */
function writeStub(dir: string, name: string, opts: StubOptions = {}): string {
  const stubPath = join(dir, name);
  const lines: string[] = ['"use strict";', 'const fs = require("node:fs");'];
  if (opts.recordFile !== undefined) {
    lines.push(`const RECORD_FILE = ${JSON.stringify(opts.recordFile)};`);
  }
  if (opts.counterFile !== undefined) {
    lines.push(`const COUNTER_FILE = ${JSON.stringify(opts.counterFile)};`);
  }
  lines.push(
    'const task = (() => { try { return fs.readFileSync(0, "utf8"); } catch { return ""; } })();',
    'if (typeof RECORD_FILE !== "undefined") fs.writeFileSync(RECORD_FILE, JSON.stringify({ argv: process.argv.slice(2), stdin: task }));',
    'if (typeof COUNTER_FILE !== "undefined") fs.appendFileSync(COUNTER_FILE, task + "\\n");',
  );
  const finish: string[] = ["function finish() {"];
  if (opts.stdout !== undefined) finish.push(`  process.stdout.write(${JSON.stringify(opts.stdout)});`);
  if (opts.stderr !== undefined) finish.push(`  process.stderr.write(${JSON.stringify(opts.stderr)});`);
  finish.push(`  process.exitCode = ${opts.exitCode ?? 0};`, "}");
  if (opts.sleepMs !== undefined) {
    lines.push(...finish, `setTimeout(finish, ${String(opts.sleepMs)});`);
  } else {
    lines.push(...finish, "finish();");
  }
  writeFileSync(stubPath, `${lines.join("\n")}\n`, "utf8");
  return stubPath;
}

interface RecordedStub {
  argv: string[];
  stdin: string;
}

function readRecord(path: string): RecordedStub {
  return JSON.parse(readFileSync(path, "utf8")) as RecordedStub;
}

// --- worker-level wiring tests (stubbed tirionCommand) -----------------------

test("dispatch maps a successful stub run and delivers the task as one --prompt element", async () => {
  const dir = tempDir("tg-m3-tirion-ok-");
  const recordFile = join(dir, "record.json");
  const stub = writeStub(dir, "stub-ok.js", { recordFile, stdout: "STUB_OK_MARKER\n" });
  const worker = new TirionCliWorker({
    tirionCommand: process.execPath,
    extraArgs: stub,
    cwd: dir,
    timeoutMs: 30_000,
  });
  try {
    const task = "write a pytest test for semverlite bump\nwith a second line";
    const result = await worker.dispatch(task);
    assert.equal(result.status, "succeeded");
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /STUB_OK_MARKER/);
    assert.equal(result.timedOut, false);
    assert.ok(result.durationMs >= 0);
    assert.ok((result.sessionId ?? "").length > 0, "run id should be present");

    const record = readRecord(recordFile);
    // The task arrives as the LAST two argv elements, as one whole value.
    assert.equal(record.argv[record.argv.length - 2], "--prompt");
    assert.equal(record.argv[record.argv.length - 1], task);
    // Omega delivered the same task to the bridge on stdin.
    assert.equal(record.stdin, task);
  } finally {
    worker.dispose();
  }
});

test("worker config (provider profile, base model, mode, timeout) reaches the worker command", async () => {
  const dir = tempDir("tg-m3-tirion-flags-");
  const recordFile = join(dir, "record.json");
  const stub = writeStub(dir, "stub-flags.js", { recordFile, stdout: "ok\n" });
  const worker = new TirionCliWorker({
    tirionCommand: process.execPath,
    extraArgs: stub,
    cwd: dir,
    providerProfile: "test-provider-profile",
    baseModel: "test-base-model",
    mode: "test-mode",
    timeoutMs: 61_000,
  });
  try {
    const result = await worker.dispatch("task with flags");
    assert.equal(result.status, "succeeded");
    const record = readRecord(recordFile);
    const argv = record.argv;
    const at = (flag: string): string => {
      const index = argv.indexOf(flag);
      assert.ok(index >= 0, `expected ${flag} in argv`);
      return argv[index + 1] as string;
    };
    assert.equal(at("--build-provider-profile"), "test-provider-profile");
    assert.equal(at("--build-base-model"), "test-base-model");
    assert.equal(at("--mode"), "test-mode");
    // 61000 ms → ceil(61 s) seconds passed to --timeout.
    assert.equal(at("--timeout"), "61");
  } finally {
    worker.dispose();
  }
});

test("a non-zero stub exit maps to failed with the stub's stderr", async () => {
  const dir = tempDir("tg-m3-tirion-fail-");
  const stub = writeStub(dir, "stub-fail.js", {
    stderr: "stub failure marker\n",
    exitCode: 3,
  });
  const worker = new TirionCliWorker({
    tirionCommand: process.execPath,
    extraArgs: stub,
    cwd: dir,
    timeoutMs: 30_000,
  });
  try {
    const result = await worker.dispatch("task that fails");
    assert.equal(result.status, "failed");
    assert.equal(result.exitCode, 3);
    assert.match(result.stderr, /stub failure marker/);
    assert.equal(result.timedOut, false);
  } finally {
    worker.dispose();
  }
});

test("a stub that overruns its timeout maps to timeout (bridge backstop, exit 143)", async () => {
  const dir = tempDir("tg-m3-tirion-timeout-");
  const stub = writeStub(dir, "stub-slow.js", { sleepMs: 10_000, stdout: "late\n" });
  const worker = new TirionCliWorker({
    tirionCommand: process.execPath,
    extraArgs: stub,
    cwd: dir,
    timeoutMs: 1_500,
  });
  const started = Date.now();
  try {
    const result = await worker.dispatch("task that runs too long");
    const elapsed = Date.now() - started;
    assert.equal(result.status, "timeout");
    assert.equal(result.timedOut, true);
    // The bridge backstop (TIRION_TIMEOUT_SEC = ceil(1500/1000) = 2 s) ends it
    // with Tirion's timeout exit code, well before the 10 s stub sleep ends.
    assert.equal(result.exitCode, TIRION_TIMEOUT_EXIT_CODE);
    assert.ok(elapsed < 8_000, `expected a fast timeout, took ${String(elapsed)} ms`);
  } finally {
    worker.dispose();
  }
});

test("an unspawnable worker command maps to error, never a raw throw", async () => {
  const dir = tempDir("tg-m3-tirion-nospawn-");
  const worker = new TirionCliWorker({
    tirionCommand: join(dir, "definitely-missing-tirion.exe"),
    cwd: dir,
    timeoutMs: 30_000,
  });
  try {
    const result = await worker.dispatch("task with a missing command");
    assert.equal(result.status, "error");
    assert.equal(result.exitCode, BRIDGE_SPAWN_FAILURE_EXIT_CODE);
    assert.match(result.stderr, new RegExp(BRIDGE_SPAWN_FAILURE_MARKER.replace(":", "\:")));
    assert.match(result.detail, /TIRION_BRIDGE_SPAWN_FAILED/);
  } finally {
    worker.dispose();
  }
});

test("an empty task is rejected without invoking the worker command", async () => {
  const dir = tempDir("tg-m3-tirion-empty-");
  const recordFile = join(dir, "record.json");
  const stub = writeStub(dir, "stub-never.js", { recordFile, stdout: "should not run\n" });
  const worker = new TirionCliWorker({
    tirionCommand: process.execPath,
    extraArgs: stub,
    cwd: dir,
  });
  try {
    const result = await worker.dispatch("   ");
    assert.equal(result.status, "error");
    assert.match(result.detail, /empty task/);
    assert.equal(existsSync(recordFile), false, "the stub must not have run");
  } finally {
    worker.dispose();
  }
});

test("a session store persists the dispatch and returns its session id", async () => {
  const dir = tempDir("tg-m3-tirion-store-");
  const stub = writeStub(dir, "stub-store.js", { stdout: "STUB_STORE_OK\n" });
  const sessionStorePath = join(dir, "sessions", "tirion-sessions.json");
  const worker = new TirionCliWorker({
    tirionCommand: process.execPath,
    extraArgs: stub,
    cwd: dir,
    sessionStorePath,
    maxConversations: 2,
  });
  try {
    const result = await worker.dispatch("persisted task");
    assert.equal(result.status, "succeeded");
    assert.ok((result.sessionId ?? "").length > 0, "session id should be present");

    const store = new FileSubagentSessionStore(sessionStorePath);
    const records = await store.list();
    assert.equal(records.length, 1);
    const record = records[0];
    assert.ok(record !== undefined);
    assert.equal(record?.id, result.sessionId);
    assert.equal(record?.status, "succeeded");
    assert.equal(record?.task, "persisted task");
    assert.equal(record?.result?.exitCode, 0);
    assert.match(record?.result?.stdout ?? "", /STUB_STORE_OK/);
  } finally {
    worker.dispose();
  }
});

test("recovery: a task in a terminal store status is not re-dispatched", async () => {
  const dir = tempDir("tg-m3-tirion-recovery-");
  const counterFile = join(dir, "dispatch-count.txt");
  const stub = writeStub(dir, "stub-count.js", { counterFile, stdout: "STUB_OK\n" });
  const worker = new TirionCliWorker({
    tirionCommand: process.execPath,
    extraArgs: stub,
    cwd: dir,
  });
  const store = new M3TaskStore(join(dir, "data"));
  const taskId = "tg-wiring-1";
  try {
    let dispatched = 0;
    let skipped = 0;
    // Mirrors the shipped workflow's loop: terminal tasks are never re-run.
    for (let pass = 0; pass < 3; pass += 1) {
      if (!store.needsRun(taskId)) {
        skipped += 1;
        continue;
      }
      const attempts = store.attempts(taskId) + 1;
      store.markVerifying(taskId, attempts);
      const result = await worker.dispatch(`task for ${taskId}`);
      assert.equal(result.status, "succeeded");
      dispatched += 1;
      const outcome: VerificationOutcome = {
        taskId,
        status: "verified",
        category: "passed",
        exitCode: 0,
        passed: 1,
        failed: 0,
        errors: 0,
        elapsedMs: result.durationMs,
        detail: "stub worker",
        verifiedAt: new Date().toISOString(),
      };
      store.complete(taskId, attempts, "verified", outcome);
    }
    assert.equal(dispatched, 1);
    assert.equal(skipped, 2, "passes two and three must skip the terminal task");
    const lines = readFileSync(counterFile, "utf8").split("\n").filter((l) => l.length > 0);
    assert.equal(lines.length, 1, "the stub worker must have run exactly once");
  } finally {
    worker.dispose();
  }
});

// --- bridge-level tests (spawned directly; stub worker command) --------------

interface BridgeRun {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run the compiled bridge as a child process, feeding it a task on stdin. */
function runBridge(overrides: Record<string, string>, stdinData: string): Promise<BridgeRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BRIDGE_PATH], {
      env: {
        ...process.env,
        ...overrides,
      },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdinData);
  });
}

test("bridge argv unit: extra args first, config flags, task last as one --prompt value", () => {
  const args = buildTirionArgs({
    task: "line one\nline two --not-a-flag",
    providerProfile: "p1",
    baseModel: "m1",
    mode: "md1",
    timeoutSec: 42,
    extraArgs: ["stub.js", "--format", "jsonl"],
  });
  assert.deepEqual(args, [
    "stub.js",
    "--format",
    "jsonl",
    "--build-provider-profile",
    "p1",
    "--build-base-model",
    "m1",
    "--mode",
    "md1",
    "--timeout",
    "42",
    "--prompt",
    "line one\nline two --not-a-flag",
  ]);
  // The task is exactly one argv element, quoted or not.
  assert.equal(args.filter((a) => a === "--prompt").length, 1);
});

test("bridge tokenizer: whitespace, quotes and Windows-path backslashes", () => {
  assert.deepEqual(tokenizeExtraArgs("a b   c"), ["a", "b", "c"]);
  assert.deepEqual(tokenizeExtraArgs('"two words" plain'), ["two words", "plain"]);
  assert.deepEqual(tokenizeExtraArgs("'single quoted' x"), ["single quoted", "x"]);
  // Backslashes survive unless they escape a double quote or another backslash.
  assert.deepEqual(tokenizeExtraArgs(String.raw`"C:\Users\me\stub.js"`), [String.raw`C:\Users\me\stub.js`]);
  assert.deepEqual(tokenizeExtraArgs(String.raw`"say \"hi\""`), ["say \"hi\""]);
  assert.deepEqual(tokenizeExtraArgs(""), []);
});

test("bridge: task from stdin becomes --prompt, child stdout streams through, exit code passes", async () => {
  const dir = tempDir("tg-m3-bridge-ok-");
  const recordFile = join(dir, "record.json");
  const stub = writeStub(dir, "stub-ok.js", { recordFile, stdout: "BRIDGE_STREAM_MARKER\n" });
  const task = "bridge task\nsecond line";
  const run = await runBridge(
    {
      TIRION_COMMAND: process.execPath,
      TIRION_EXTRA_ARGS: stub,
      TIRION_TIMEOUT_SEC: "30",
    },
    task,
  );
  assert.equal(run.code, 0, `bridge stderr: ${run.stderr}`);
  assert.match(run.stdout, /BRIDGE_STREAM_MARKER/);
  const record = readRecord(recordFile);
  assert.equal(record.argv[record.argv.length - 2], "--prompt");
  assert.equal(record.argv[record.argv.length - 1], task);
  assert.equal(record.stdin, task);
});

test("bridge: propagates the child's non-zero exit code", async () => {
  const dir = tempDir("tg-m3-bridge-fail-");
  const stub = writeStub(dir, "stub-fail.js", { stderr: "bridge fail marker\n", exitCode: 3 });
  const run = await runBridge(
    { TIRION_COMMAND: process.execPath, TIRION_EXTRA_ARGS: stub },
    "failing task",
  );
  assert.equal(run.code, 3);
  assert.match(run.stderr, /bridge fail marker/);
});

test("bridge: exits 127 with a marker when the worker command cannot be spawned", async () => {
  const dir = tempDir("tg-m3-bridge-nospawn-");
  const run = await runBridge(
    { TIRION_COMMAND: join(dir, "no-such-tirion.exe") },
    "task with a missing command",
  );
  assert.equal(run.code, BRIDGE_SPAWN_FAILURE_EXIT_CODE);
  assert.match(run.stderr, new RegExp(BRIDGE_SPAWN_FAILURE_MARKER.replace(":", "\:")));
});

test("bridge: TIRION_TIMEOUT_SEC backstop kills an overrunning child with exit 143", async () => {
  const dir = tempDir("tg-m3-bridge-timeout-");
  const stub = writeStub(dir, "stub-slow.js", { sleepMs: 10_000 });
  const started = Date.now();
  const run = await runBridge(
    { TIRION_COMMAND: process.execPath, TIRION_EXTRA_ARGS: stub, TIRION_TIMEOUT_SEC: "2" },
    "slow task",
  );
  const elapsed = Date.now() - started;
  assert.equal(run.code, TIRION_TIMEOUT_EXIT_CODE);
  assert.ok(elapsed < 8_000, `expected the backstop to fire quickly, took ${String(elapsed)} ms`);
});

// --- generation-layer tests (fake worker; nothing spawned) -------------------

function sampleTask(): TestTaskDefinition {
  return {
    id: "tg-0001",
    title: "bump rejects a pre-release without a build number",
    description: "SemVerLite.bump must reject malformed input instead of guessing.",
    priority: "high",
    acceptanceCriteria: ["bump('1.2.3', 'major') yields '2.0.0'", "invalid input throws"],
    targetModule: "semverlite.version",
    artifact: "test_tg_0001.py",
  };
}

test("buildTestGenerationPrompt names the task, target, criteria and output contract", () => {
  const prompt = buildTestGenerationPrompt(sampleTask());
  assert.match(prompt, /tg-0001/);
  assert.match(prompt, /semverlite\.version/);
  assert.match(prompt, /bump\('1\.2\.3', 'major'\) yields '2\.0\.0'/);
  assert.match(prompt, /pytest/);
  assert.match(prompt, /test_tg_0001\.py/);
});

test("generateArtifactWithTirion returns the worker's stdout as content", async () => {
  const generated = "def test_bump():\n    assert True\n";
  const worker = {
    dispatch: async (_task: string): Promise<TirionWorkerResult> => ({
      status: "succeeded",
      exitCode: 0,
      stdout: generated,
      stderr: "",
      timedOut: false,
      durationMs: 12,
      sessionId: "run-fake-1",
      detail: "ok",
    }),
  };
  const outcome = await generateArtifactWithTirion(sampleTask(), worker);
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.content, generated.trim());
  assert.equal(outcome.sessionId, "run-fake-1");
});

test("generateArtifactWithTirion reports a failed worker clearly", async () => {
  const worker = {
    dispatch: async (_task: string): Promise<TirionWorkerResult> => ({
      status: "failed",
      exitCode: 3,
      stdout: "",
      stderr: "tirion not found",
      timedOut: false,
      durationMs: 5,
      detail: "tirion not found",
    }),
  };
  const outcome = await generateArtifactWithTirion(sampleTask(), worker);
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.match(outcome.reason, /status=failed/);
  assert.equal(outcome.status, "failed");
});

test("generateArtifactWithTirion rejects an empty successful output", async () => {
  const worker = {
    dispatch: async (_task: string): Promise<TirionWorkerResult> => ({
      status: "succeeded",
      exitCode: 0,
      stdout: "   \n",
      stderr: "",
      timedOut: false,
      durationMs: 3,
      detail: "tirion exited 0 with empty output",
    }),
  };
  const outcome = await generateArtifactWithTirion(sampleTask(), worker);
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.match(outcome.reason, /no output/);
});
