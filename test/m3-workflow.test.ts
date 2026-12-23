import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TASK_CATALOG } from "../src/m3/catalog.js";
import { ArtifactTestTaskSource } from "../src/m3/dispatch.js";
import { createEvidenceLogger, readEvidence } from "../src/m3/evidence.js";
import { M3TaskStore } from "../src/m3/taskStore.js";
import type { TestTaskDefinition } from "../src/m3/types.js";
import { verifyArtifact } from "../src/m3/verify.js";
import { executeM3 } from "../src/m3/workflow.js";
import type { M3Context } from "../src/m3/workflow.js";

const repoTargetDir = fileURLToPath(new URL("../../target", import.meta.url));
const repoArtifactsDir = join(repoTargetDir, "generated_tests");

const PASS = "def test_ok():\n    assert True\n";

function synthTask(id: string, artifact: string): TestTaskDefinition {
  return {
    id,
    title: `synthetic ${id}`,
    description: `synthetic task ${id}`,
    priority: "high",
    acceptanceCriteria: ["runs green"],
    targetModule: "semverlite",
    artifact,
  };
}

interface SyntheticSpec {
  task: TestTaskDefinition;
  /** Artifact content, or null to leave the artifact file missing. */
  content: string | null;
}

function makeSyntheticContext(specs: readonly SyntheticSpec[]): M3Context {
  const dataDir = mkdtempSync(join(tmpdir(), "tg-m3-ws-"));
  const artifactsDir = mkdtempSync(join(tmpdir(), "tg-m3-art-"));
  const targetDir = mkdtempSync(join(tmpdir(), "tg-m3-tgt-"));
  const catalog: TestTaskDefinition[] = [];
  for (const spec of specs) {
    if (spec.content !== null) writeFileSync(join(artifactsDir, spec.task.artifact), spec.content, "utf8");
    catalog.push(spec.task);
  }
  return {
    source: new ArtifactTestTaskSource(catalog, artifactsDir),
    store: new M3TaskStore(dataDir),
    evidence: createEvidenceLogger(join(dataDir, "runs")),
    targetDir,
    artifactsDir,
  };
}

test("integration: a full run over the real catalog verifies every task", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "tg-m3-full-"));
  const ctx: M3Context = {
    source: new ArtifactTestTaskSource(TASK_CATALOG, repoArtifactsDir),
    store: new M3TaskStore(dataDir),
    evidence: createEvidenceLogger(join(dataDir, "runs")),
    targetDir: repoTargetDir,
    artifactsDir: repoArtifactsDir,
  };
  const summary = await executeM3(ctx);
  assert.equal(summary.total, TASK_CATALOG.length);
  assert.equal(summary.verified, TASK_CATALOG.length);
  assert.equal(summary.failed, 0);
  assert.equal(summary.allVerified, true);

  // Evidence is timestamped and covers the run lifecycle + every verification.
  const evidence = readEvidence(ctx.evidence.filePath);
  assert.ok(evidence.length > 0);
  assert.match(evidence[0].timestamp, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(evidence.some((event) => event.event === "run.started"));
  assert.ok(evidence.some((event) => event.event === "run.finished"));
  assert.equal(
    evidence.filter((event) => event.event === "verification.result").length,
    TASK_CATALOG.length,
  );

  // The evidence file on disk is valid JSONL with no credential-like keys.
  const raw = readFileSync(ctx.evidence.filePath, "utf8");
  for (const line of raw.trim().split("\n")) {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    assert.ok(!("apiKey" in parsed) && !("token" in parsed) && !("password" in parsed));
  }
});

test("recovery: a task verified in a prior run is not re-verified after restart", async () => {
  // Distinct artifact content per task: identical content would (correctly) trip
  // duplicate detection and reject tasks 2-3 instead of verifying them.
  const ctx = makeSyntheticContext([
    { task: synthTask("tg-s001", "test_s001.py"), content: "def test_one():\n    assert True\n" },
    { task: synthTask("tg-s002", "test_s002.py"), content: "def test_two():\n    assert True\n" },
    { task: synthTask("tg-s003", "test_s003.py"), content: "def test_three():\n    assert True\n" },
  ]);

  // Simulate a prior partial run: only task 1 was verified before "interruption".
  const first = ctx.source.listTasks()[0];
  const prior = await verifyArtifact({
    taskId: first.id,
    cwd: ctx.targetDir,
    artifactPath: join(ctx.artifactsDir, first.artifact),
  });
  assert.equal(prior.status, "verified");
  ctx.store.markVerifying(first.id, 1);
  ctx.store.complete(first.id, 1, prior.status, prior);

  // Restart: run the whole workflow over the same durable store.
  const summary = await executeM3(ctx);
  assert.equal(summary.allVerified, true);
  assert.equal(summary.verified, 3);

  // Task 1 kept its single attempt (not re-run); tasks 2 and 3 ran once each.
  assert.equal(ctx.store.load(first.id)?.attempts, 1);
  assert.equal(ctx.store.load("tg-s002")?.attempts, 1);
  assert.equal(ctx.store.load("tg-s003")?.attempts, 1);

  // Evidence records the skip for the already-terminal task.
  const evidence = readEvidence(ctx.evidence.filePath);
  assert.ok(
    evidence.some((event) => event.event === "task.skipped" && event.taskId === first.id),
    "expected a task.skipped evidence event",
  );
});

test("a duplicate generated test is rejected without running twice", async () => {
  const ctx = makeSyntheticContext([
    { task: synthTask("tg-s001", "test_s001.py"), content: PASS },
    { task: synthTask("tg-s002", "test_s002.py"), content: PASS }, // identical content
  ]);
  const summary = await executeM3(ctx);
  assert.equal(summary.verified, 1);
  assert.equal(summary.rejected, 1);
  const duplicate = ctx.store.load("tg-s002");
  assert.equal(duplicate?.status, "rejected");
  assert.equal(duplicate?.outcome?.category, "duplicate");
});

test("a missing generated test is rejected as invalid", async () => {
  const ctx = makeSyntheticContext([
    { task: synthTask("tg-s001", "test_s001.py"), content: null },
  ]);
  const summary = await executeM3(ctx);
  assert.equal(summary.rejected, 1);
  assert.equal(summary.verified, 0);
  const record = ctx.store.load("tg-s001");
  assert.equal(record?.status, "rejected");
  assert.equal(record?.outcome?.category, "invalid");
});

test("a failing generated test is recorded as failed and fails the summary", async () => {
  const ctx = makeSyntheticContext([
    { task: synthTask("tg-s001", "test_s001.py"), content: "def test_bad():\n    assert 1 == 2\n" },
  ]);
  const summary = await executeM3(ctx);
  assert.equal(summary.failed, 1);
  assert.equal(summary.allVerified, false);
  const record = ctx.store.load("tg-s001");
  assert.equal(record?.status, "failed");
  assert.equal(record?.outcome?.category, "assertion");
});