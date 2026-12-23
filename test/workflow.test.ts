import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_WORKFLOW_INPUT,
  analyzeResults,
  collectResults,
  defineTestGardenWorkflow,
  renderReport,
} from "../src/workflow.js";
import { createTimestampedLogger } from "../src/logging.js";
import { executeRun } from "../src/service.js";
import { countExecutionsByTask, readExecutionRecords } from "../src/store.js";

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function envelopeContent(output: unknown): unknown {
  if (typeof output !== "object" || output === null) return undefined;
  return (output as Record<string, unknown>)["content"];
}

function headlineOf(output: unknown): string | undefined {
  const content = envelopeContent(output);
  if (typeof content === "object" && content !== null) {
    const headline = (content as Record<string, unknown>)["headline"];
    if (typeof headline === "string") return headline;
  }
  return undefined;
}

test("collectResults aggregates the fixture deterministically", () => {
  const first = collectResults(DEFAULT_WORKFLOW_INPUT);
  const second = collectResults(DEFAULT_WORKFLOW_INPUT);
  assert.deepStrictEqual(first, second);
  assert.equal(first.total, 9);
  assert.equal(first.byStatus.passed, 6);
  assert.equal(first.byStatus.failed, 2);
  assert.equal(first.byStatus.skipped, 1);
  assert.equal(first.totalDurationMs, 607);
  assert.deepStrictEqual(first.slowestCase, { id: "case-004", durationMs: 210 });
  assert.deepStrictEqual(first.failedCaseIds, ["case-003", "case-007"]);
});

test("analyzeResults computes the pass rate at the threshold boundary", () => {
  const analyzed = analyzeResults(collectResults(DEFAULT_WORKFLOW_INPUT));
  assert.equal(analyzed.considered, 8);
  assert.equal(analyzed.passRate, 0.75);
  assert.equal(analyzed.thresholdMet, true);
});

test("renderReport produces a deterministic report", () => {
  const report = renderReport(analyzeResults(collectResults(DEFAULT_WORKFLOW_INPUT)));
  const again = renderReport(analyzeResults(collectResults(DEFAULT_WORKFLOW_INPUT)));
  assert.deepStrictEqual(report, again);
  assert.equal(report.headline, "nightshift-smoke: 6/8 passed (75.0%) - threshold 75.0% met");
  assert.equal(report.lines.length, 4);
});

test("the workflow definition is valid and wires the steps in order", () => {
  const defined = defineTestGardenWorkflow();
  assert.equal(defined.workflow.id, "testgarden-nightshift-report");
  assert.deepStrictEqual(
    defined.workflow.nodes.map((node) => node.id),
    ["start", "collect", "analyze", "report", "finish"],
  );
});

test("a full run succeeds with a deterministic report and each task runs once", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "testgarden-full-"));
  const outcome = await executeRun({ dataDir });
  assert.equal(outcome.status, "succeeded");
  assert.equal(headlineOf(outcome.output), "nightshift-smoke: 6/8 passed (75.0%) - threshold 75.0% met");

  const counts = countExecutionsByTask(readExecutionRecords(join(dataDir, "logs", "task-executions.jsonl")));
  assert.equal(counts["collect_results"], 1);
  assert.equal(counts["analyze_results"], 1);
  assert.equal(counts["render_report"], 1);
});

test("two independent runs produce byte-identical deterministic output", async () => {
  const dirA = mkdtempSync(join(tmpdir(), "testgarden-a-"));
  const dirB = mkdtempSync(join(tmpdir(), "testgarden-b-"));
  const a = await executeRun({ dataDir: dirA });
  const b = await executeRun({ dataDir: dirB });
  assert.equal(a.status, "succeeded");
  assert.equal(b.status, "succeeded");
  // The run output is Omega's ToolResult envelope: its `id` is a per-call random uuid and its
  // `metadata.durationMs` is transport timing, so those differ between runs. The deterministic task
  // result is the envelope's `content`; two independent runs must produce byte-identical content.
  const contentA = envelopeContent(a.output);
  const contentB = envelopeContent(b.output);
  assert.ok(contentA !== undefined);
  assert.deepStrictEqual(contentA, contentB);
  assert.equal(JSON.stringify(contentA), JSON.stringify(contentB));
});

test("the timestamped logger writes ISO-8601 JSON lines", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "testgarden-log-"));
  const logger = createTimestampedLogger(join(dataDir, "logs", "workflow.log"));
  logger.log("hello", { runId: "r1", step: 2 });
  logger.log("world");
  const lines = readFileSync(join(dataDir, "logs", "workflow.log"), "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  for (const line of lines) {
    const record = JSON.parse(line) as { timestamp: string; message: string };
    assert.match(record.timestamp, ISO_TIMESTAMP);
  }
  const first = JSON.parse(lines[0]) as { message: string; runId?: string; step?: number };
  assert.equal(first.message, "hello");
  assert.equal(first.runId, "r1");
  assert.equal(first.step, 2);
});