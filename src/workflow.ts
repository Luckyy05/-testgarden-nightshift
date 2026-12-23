import { defineWorkflow, inputStep, outputStep, toolStep } from "@future-agi/omega-core";
import type { JsonObject, OmegaWorkflow, ToolDefinition } from "@future-agi/omega-core";
import type { ExecutionRecorder } from "./store.js";

// ---------------------------------------------------------------------------
// Deterministic task inputs and outputs.
//
// Every JSON shape below is a `type` alias with mutable arrays so it is assignable to Omega's
// `JsonValue`/`JsonObject` (which use mutable array and index-signature types). The tasks are pure:
// identical input always yields byte-identical output, with no clock, randomness, or I/O.
// ---------------------------------------------------------------------------

export type TestCaseRecord = {
  id: string;
  status: string;
  durationMs: number;
};

export type NightshiftInput = {
  suite: string;
  passThreshold: number;
  cases: TestCaseRecord[];
};

export type SlowestCase = {
  id: string;
  durationMs: number;
};

export type StatusCounts = {
  passed: number;
  failed: number;
  skipped: number;
};

export type CollectOutput = {
  suite: string;
  passThreshold: number;
  total: number;
  byStatus: StatusCounts;
  totalDurationMs: number;
  slowestCase: SlowestCase | null;
  failedCaseIds: string[];
};

export type AnalyzeOutput = {
  suite: string;
  passThreshold: number;
  total: number;
  considered: number;
  passed: number;
  failed: number;
  skipped: number;
  passRate: number;
  thresholdMet: boolean;
  slowestCase: SlowestCase | null;
  failedCaseIds: string[];
};

export type ReportMetrics = {
  passRate: number;
  thresholdMet: boolean;
  total: number;
  considered: number;
};

export type ReportOutput = {
  suite: string;
  headline: string;
  lines: string[];
  metrics: ReportMetrics;
};

/** The fixed, deterministic workflow input: a captured nightshift test run. */
export const DEFAULT_WORKFLOW_INPUT: NightshiftInput = {
  suite: "nightshift-smoke",
  passThreshold: 0.75,
  cases: [
    { id: "case-001", status: "passed", durationMs: 120 },
    { id: "case-002", status: "passed", durationMs: 45 },
    { id: "case-003", status: "failed", durationMs: 30 },
    { id: "case-004", status: "passed", durationMs: 210 },
    { id: "case-005", status: "skipped", durationMs: 0 },
    { id: "case-006", status: "passed", durationMs: 88 },
    { id: "case-007", status: "failed", durationMs: 17 },
    { id: "case-008", status: "passed", durationMs: 64 },
    { id: "case-009", status: "passed", durationMs: 33 },
  ],
};

// --- Task 1: collect --------------------------------------------------------

/** Aggregate the captured cases deterministically. */
export function collectResults(input: NightshiftInput): CollectOutput {
  const byStatus: StatusCounts = { passed: 0, failed: 0, skipped: 0 };
  const failedCaseIds: string[] = [];
  let totalDurationMs = 0;
  let slowestCase: SlowestCase | null = null;
  for (const testCase of input.cases) {
    if (testCase.status === "passed") byStatus.passed += 1;
    else if (testCase.status === "failed") {
      byStatus.failed += 1;
      failedCaseIds.push(testCase.id);
    } else if (testCase.status === "skipped") byStatus.skipped += 1;
    totalDurationMs += testCase.durationMs;
    if (slowestCase === null || testCase.durationMs > slowestCase.durationMs) {
      slowestCase = { id: testCase.id, durationMs: testCase.durationMs };
    }
  }
  return {
    suite: input.suite,
    passThreshold: input.passThreshold,
    total: input.cases.length,
    byStatus,
    totalDurationMs,
    slowestCase,
    failedCaseIds,
  };
}

// --- Task 2: analyze --------------------------------------------------------

/** Compute the pass rate and the threshold decision deterministically. */
export function analyzeResults(input: CollectOutput): AnalyzeOutput {
  const considered = input.total - input.byStatus.skipped;
  const passRate = considered === 0 ? 0 : input.byStatus.passed / considered;
  return {
    suite: input.suite,
    passThreshold: input.passThreshold,
    total: input.total,
    considered,
    passed: input.byStatus.passed,
    failed: input.byStatus.failed,
    skipped: input.byStatus.skipped,
    passRate,
    thresholdMet: passRate >= input.passThreshold,
    slowestCase: input.slowestCase,
    failedCaseIds: input.failedCaseIds,
  };
}

// --- Task 3: report ---------------------------------------------------------

/** Render a deterministic textual report from the analysis. */
export function renderReport(input: AnalyzeOutput): ReportOutput {
  const percent = (value: number): string => `${(value * 100).toFixed(1)}%`;
  const verdict = input.thresholdMet ? "met" : "not met";
  const slowest =
    input.slowestCase === null
      ? "slowest case: none"
      : `slowest case: ${input.slowestCase.id} (${input.slowestCase.durationMs} ms)`;
  const failed =
    input.failedCaseIds.length === 0 ? "failed cases: none" : `failed cases: ${input.failedCaseIds.join(", ")}`;
  const headline = `${input.suite}: ${input.passed}/${input.considered} passed (${percent(
    input.passRate,
  )}) - threshold ${percent(input.passThreshold)} ${verdict}`;
  return {
    suite: input.suite,
    headline,
    lines: [
      `total cases: ${input.total} (passed ${input.passed}, failed ${input.failed}, skipped ${input.skipped})`,
      `pass rate: ${percent(input.passRate)} of ${input.considered} considered vs threshold ${percent(
        input.passThreshold,
      )} - ${verdict}`,
      slowest,
      failed,
    ],
    metrics: {
      passRate: input.passRate,
      thresholdMet: input.thresholdMet,
      total: input.total,
      considered: input.considered,
    },
  };
}

// --- JSON Schema for tool inputs --------------------------------------------
//
// Standard JSON Schema constructs only. `slowestCase` is nullable, expressed with `anyOf`.

const testCaseSchema: JsonObject = {
  type: "object",
  properties: {
    id: { type: "string" },
    status: { type: "string" },
    durationMs: { type: "integer" },
  },
  required: ["id", "status", "durationMs"],
  additionalProperties: false,
};

const slowestCaseSchema: JsonObject = {
  anyOf: [
    {
      type: "object",
      properties: { id: { type: "string" }, durationMs: { type: "integer" } },
      required: ["id", "durationMs"],
      additionalProperties: false,
    },
    { type: "null" },
  ],
};

/** Schema of the workflow input (`NightshiftInput`). */
const nightshiftInputSchema: JsonObject = {
  type: "object",
  properties: {
    suite: { type: "string" },
    passThreshold: { type: "number" },
    cases: { type: "array", items: testCaseSchema },
  },
  required: ["suite", "passThreshold", "cases"],
  additionalProperties: false,
};

/** Schema of `CollectOutput`; also the input schema of the analyze tool. */
const collectOutputSchema: JsonObject = {
  type: "object",
  properties: {
    suite: { type: "string" },
    passThreshold: { type: "number" },
    total: { type: "integer" },
    byStatus: {
      type: "object",
      properties: {
        passed: { type: "integer" },
        failed: { type: "integer" },
        skipped: { type: "integer" },
      },
      required: ["passed", "failed", "skipped"],
      additionalProperties: false,
    },
    totalDurationMs: { type: "integer" },
    slowestCase: slowestCaseSchema,
    failedCaseIds: { type: "array", items: { type: "string" } },
  },
  required: [
    "suite",
    "passThreshold",
    "total",
    "byStatus",
    "totalDurationMs",
    "slowestCase",
    "failedCaseIds",
  ],
  additionalProperties: false,
};

/** Schema of `AnalyzeOutput`; also the input schema of the report tool. */
const analyzeOutputSchema: JsonObject = {
  type: "object",
  properties: {
    suite: { type: "string" },
    passThreshold: { type: "number" },
    total: { type: "integer" },
    considered: { type: "integer" },
    passed: { type: "integer" },
    failed: { type: "integer" },
    skipped: { type: "integer" },
    passRate: { type: "number" },
    thresholdMet: { type: "boolean" },
    slowestCase: slowestCaseSchema,
    failedCaseIds: { type: "array", items: { type: "string" } },
  },
  required: [
    "suite",
    "passThreshold",
    "total",
    "considered",
    "passed",
    "failed",
    "skipped",
    "passRate",
    "thresholdMet",
    "slowestCase",
    "failedCaseIds",
  ],
  additionalProperties: false,
};

/**
 * Build the three deterministic workflow tools, in pipeline order, optionally recording each
 * execution. Each tool is pure; the recorder (when present) appends one line after a successful run.
 */
export function createNightshiftTools(recorder?: ExecutionRecorder): ToolDefinition[] {
  const collectTool: ToolDefinition = {
    name: "collect_results",
    description: "Deterministically aggregate captured nightshift test-case results.",
    inputSchema: nightshiftInputSchema,
    annotations: { readOnly: true, idempotent: true },
    execute: (input) => {
      const output = collectResults(input as NightshiftInput);
      recorder?.record("collect_results", input);
      return output;
    },
  };

  const analyzeTool: ToolDefinition = {
    name: "analyze_results",
    description: "Deterministically compute the pass rate and the threshold decision.",
    inputSchema: collectOutputSchema,
    annotations: { readOnly: true, idempotent: true },
    execute: (input) => {
      const output = analyzeResults(input as CollectOutput);
      recorder?.record("analyze_results", input);
      return output;
    },
  };

  const reportTool: ToolDefinition = {
    name: "render_report",
    description: "Deterministically render a textual report from the analysis.",
    inputSchema: analyzeOutputSchema,
    annotations: { readOnly: true, idempotent: true },
    execute: (input) => {
      const output = renderReport(input as AnalyzeOutput);
      recorder?.record("render_report", input);
      return output;
    },
  };

  return [collectTool, analyzeTool, reportTool];
}

/**
 * Define the M1 workflow: input -> collect -> analyze -> report -> output, wired in declaration
 * order. The analyze and report steps take the previous step's `content` as their input. `defineWorkflow`
 * validates the graph and throws if it is malformed.
 */
export function defineTestGardenWorkflow(): OmegaWorkflow {
  const [collectTool, analyzeTool, reportTool] = createNightshiftTools();
  return defineWorkflow({
    id: "testgarden-nightshift-report",
    name: "TestGarden Nightshift Report",
    description: "M1: deterministic test-report pipeline with durable checkpoint/resume.",
    version: "1.0.0",
    steps: [
      inputStep("start"),
      toolStep("collect", collectTool, { label: "Collect results" }),
      toolStep("analyze", analyzeTool, { label: "Analyze results", inputFrom: "nodes.collect.content" }),
      toolStep("report", reportTool, { label: "Render report", inputFrom: "nodes.analyze.content" }),
      outputStep("finish"),
    ],
  });
}