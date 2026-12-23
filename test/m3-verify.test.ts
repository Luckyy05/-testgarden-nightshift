import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classify, parseCounts, verifyArtifact } from "../src/m3/verify.js";

function makeArtifact(content: string | null, name = "test_synth.py"): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), "tg-m3-verify-"));
  const path = join(dir, name);
  if (content !== null) writeFileSync(path, content, "utf8");
  return { dir, path };
}

// --- Unit: summary parsing and classification (no process spawn) -------------

test("parseCounts reads pytest summary lines", () => {
  assert.deepEqual(parseCounts("2 failed, 1 passed in 0.10s"), { passed: 1, failed: 2, errors: 0 });
  assert.deepEqual(parseCounts("1 error in 0.03s"), { passed: 0, failed: 0, errors: 1 });
  assert.deepEqual(parseCounts("3 passed in 0.05s"), { passed: 3, failed: 0, errors: 0 });
  assert.deepEqual(parseCounts("no tests ran in 0.02s"), { passed: 0, failed: 0, errors: 0 });
});

test("classify maps exit codes and flags to statuses and categories", () => {
  const base = { stdout: "", stderr: "", timedOut: false };
  assert.equal(classify({ ...base, exitCode: 0, stdout: "1 passed in 0.0s" }, 1000).category, "passed");
  assert.equal(classify({ ...base, exitCode: 5, stdout: "no tests ran" }, 1000).category, "invalid");
  assert.equal(classify({ ...base, exitCode: 2, stdout: "1 error" }, 1000).category, "collection");
  assert.equal(classify({ ...base, exitCode: 1, stdout: "1 failed" }, 1000).category, "assertion");
  assert.equal(classify({ ...base, exitCode: 1, stdout: "1 error" }, 1000).category, "collection");
  assert.equal(classify({ ...base, exitCode: null, timedOut: true }, 1000).category, "timeout");
  assert.equal(classify({ ...base, exitCode: null, spawnError: "spawn ENOENT" }, 1000).category, "infrastructure");
  assert.equal(classify({ ...base, exitCode: 4, stdout: "usage error" }, 1000).category, "infrastructure");
});

// --- Integration: real pytest runs over synthetic artifacts ------------------

test("a passing artifact verifies with a real exit code and count", async () => {
  const { dir, path } = makeArtifact("def test_ok():\n    assert True\n\ndef test_ok2():\n    assert 1 + 1 == 2\n");
  const outcome = await verifyArtifact({ taskId: "tg-pass", cwd: dir, artifactPath: path });
  assert.equal(outcome.status, "verified");
  assert.equal(outcome.category, "passed");
  assert.equal(outcome.exitCode, 0);
  assert.equal(outcome.passed, 2);
  assert.equal(outcome.failed, 0);
});

test("an assertion failure is classified as failed/assertion", async () => {
  const { dir, path } = makeArtifact("def test_bad():\n    assert 1 == 2\n");
  const outcome = await verifyArtifact({ taskId: "tg-fail", cwd: dir, artifactPath: path });
  assert.equal(outcome.status, "failed");
  assert.equal(outcome.category, "assertion");
  assert.equal(outcome.exitCode, 1);
  assert.equal(outcome.failed, 1);
});

test("an import/collection error is classified as error/collection", async () => {
  const { dir, path } = makeArtifact("import nonexistent_module_tg_xyz\n\ndef test_x():\n    assert True\n");
  const outcome = await verifyArtifact({ taskId: "tg-collect", cwd: dir, artifactPath: path });
  assert.equal(outcome.status, "error");
  assert.equal(outcome.category, "collection");
});

test("an artifact with no tests is rejected as invalid", async () => {
  const { dir, path } = makeArtifact("x = 1\n");
  const outcome = await verifyArtifact({ taskId: "tg-empty", cwd: dir, artifactPath: path });
  assert.equal(outcome.status, "rejected");
  assert.equal(outcome.category, "invalid");
});

test("a missing artifact is rejected as invalid without spawning", async () => {
  const { dir } = makeArtifact(null);
  const outcome = await verifyArtifact({
    taskId: "tg-missing",
    cwd: dir,
    artifactPath: join(dir, "does_not_exist.py"),
  });
  assert.equal(outcome.status, "rejected");
  assert.equal(outcome.category, "invalid");
  assert.equal(outcome.exitCode, null);
});

test("an overrunning artifact is killed and classified as timeout", async () => {
  const { dir, path } = makeArtifact("import time\n\ndef test_slow():\n    time.sleep(30)\n");
  const started = Date.now();
  const outcome = await verifyArtifact({
    taskId: "tg-timeout",
    cwd: dir,
    artifactPath: path,
    timeoutMs: 1500,
  });
  assert.equal(outcome.status, "timeout");
  assert.equal(outcome.category, "timeout");
  assert.ok(Date.now() - started < 15_000, "should be killed well before the sleep finishes");
});