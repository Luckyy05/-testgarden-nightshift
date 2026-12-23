import { join } from "node:path";
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  toolStep,
} from "@future-agi/omega-core";
import type { OmegaWorkflow, ToolDefinition } from "@future-agi/omega-core";
import { prepareTasks } from "./dispatch.js";
import type { TestTaskSource } from "./dispatch.js";
import { createEvidenceLogger } from "./evidence.js";
import type { EvidenceLogger } from "./evidence.js";
import { M3TaskStore } from "./taskStore.js";
import { verifyArtifact } from "./verify.js";
import type {
  M3Summary,
  TaskRecord,
  TestTaskDefinition,
  TerminalTaskStatus,
  VerificationCategory,
  VerificationOutcome,
} from "./types.js";

/** Everything the M3 tools need, shared by closure across the workflow. */
export interface M3Context {
  readonly source: TestTaskSource;
  readonly store: M3TaskStore;
  readonly evidence: EvidenceLogger;
  /** Directory pytest runs in (the target dir: has pytest.ini + semverlite). */
  readonly targetDir: string;
  /** Directory holding the generated pytest artifacts. */
  readonly artifactsDir: string;
  readonly pythonExecutable?: string;
  readonly timeoutMs?: number;
}

function rejectOutcome(
  taskId: string,
  category: VerificationCategory,
  detail: string,
): VerificationOutcome {
  return {
    taskId,
    status: "rejected",
    category,
    exitCode: null,
    passed: 0,
    failed: 0,
    errors: 0,
    elapsedMs: 0,
    detail,
    verifiedAt: new Date().toISOString(),
  };
}

/** Build the three Omega tool steps, closed over the shared M3 context. */
export function createM3Tools(ctx: M3Context): ToolDefinition[] {
  const analyzeTool: ToolDefinition = {
    name: "m3_analyze",
    description: "Validate the task catalog and report how many tasks are planned.",
    // The tools read their state from the shared M3Context, not the step input,
    // so the input schema stays permissive (each step receives the previous
    // step's ToolResult envelope, which must not be rejected).
    inputSchema: { type: "object" },
    annotations: { readOnly: true, idempotent: true },
    execute: async () => {
      const { prepared, problems } = await prepareTasks(ctx.source);
      ctx.evidence.record({
        event: "analyze.completed",
        detail: `${prepared.length} tasks, ${problems.length} catalog problems`,
      });
      return { taskCount: prepared.length, problemCount: problems.length };
    },
  };

  const verifyTool: ToolDefinition = {
    name: "m3_verify",
    description:
      "Verify each generated test artifact with a real pytest run, persisting per-task state and evidence; terminal tasks are skipped on recovery.",
    // The tools read their state from the shared M3Context, not the step input,
    // so the input schema stays permissive (each step receives the previous
    // step's ToolResult envelope, which must not be rejected).
    inputSchema: { type: "object" },
    annotations: { readOnly: true, idempotent: true },
    execute: async () => {
      const { prepared } = await prepareTasks(ctx.source);
      let processed = 0;
      let skipped = 0;
      for (const entry of prepared) {
        const task = entry.task;
        // Recovery first: a task already in a terminal status is never re-run.
        if (!ctx.store.needsRun(task.id)) {
          const previous = ctx.store.load(task.id);
          ctx.evidence.record({
            event: "task.skipped",
            taskId: task.id,
            status: previous?.status,
            attempts: previous?.attempts,
            detail: "terminal status; not re-run after interruption/restart",
          });
          skipped += 1;
          continue;
        }
        const attempts = ctx.store.attempts(task.id) + 1;
        if (entry.duplicateOf !== undefined) {
          const outcome = rejectOutcome(task.id, "duplicate", `duplicate artifact of ${entry.duplicateOf}`);
          ctx.store.complete(task.id, attempts, "rejected", outcome);
          ctx.evidence.record({
            event: "task.rejected",
            taskId: task.id,
            status: "rejected",
            category: "duplicate",
            attempts,
            detail: outcome.detail,
          });
          processed += 1;
          continue;
        }
        if (entry.missing === true) {
          const outcome = rejectOutcome(task.id, "invalid", "artifact file is missing");
          ctx.store.complete(task.id, attempts, "rejected", outcome);
          ctx.evidence.record({
            event: "task.rejected",
            taskId: task.id,
            status: "rejected",
            category: "invalid",
            attempts,
            detail: outcome.detail,
          });
          processed += 1;
          continue;
        }
        ctx.store.markVerifying(task.id, attempts);
        ctx.evidence.record({ event: "task.started", taskId: task.id, attempts });
        const outcome = await verifyArtifact({
          taskId: task.id,
          cwd: ctx.targetDir,
          artifactPath: join(ctx.artifactsDir, task.artifact),
          timeoutMs: ctx.timeoutMs,
          pythonExecutable: ctx.pythonExecutable,
        });
        ctx.store.complete(task.id, attempts, outcome.status, outcome);
        ctx.evidence.record({
          event: "verification.result",
          taskId: task.id,
          status: outcome.status,
          category: outcome.category,
          exitCode: outcome.exitCode,
          passed: outcome.passed,
          failed: outcome.failed,
          errors: outcome.errors,
          elapsedMs: outcome.elapsedMs,
          attempts,
          detail: outcome.detail,
        });
        processed += 1;
      }
      return { processed, skipped };
    },
  };

  const summarizeTool: ToolDefinition = {
    name: "m3_summarize",
    description: "Aggregate per-task outcomes into the run summary.",
    // The tools read their state from the shared M3Context, not the step input,
    // so the input schema stays permissive (each step receives the previous
    // step's ToolResult envelope, which must not be rejected).
    inputSchema: { type: "object" },
    annotations: { readOnly: true, idempotent: true },
    execute: async () => {
      const summary = summarizeStore(ctx.source.listTasks(), ctx.store);
      ctx.evidence.record({
        event: "summarize.completed",
        detail: `verified=${summary.verified} failed=${summary.failed} rejected=${summary.rejected} timeout=${summary.timeout} error=${summary.error} pending=${summary.pending}`,
      });
      return {
        total: summary.total,
        verified: summary.verified,
        failed: summary.failed,
        rejected: summary.rejected,
        timeout: summary.timeout,
        error: summary.error,
        pending: summary.pending,
        allVerified: summary.allVerified,
      };
    },
  };

  return [analyzeTool, verifyTool, summarizeTool];
}

/** Define the M3 Omega workflow graph: start -> analyze -> verify -> summarize -> finish. */
export function defineM3Workflow(tools: readonly ToolDefinition[]): OmegaWorkflow {
  const [analyzeTool, verifyTool, summarizeTool] = tools;
  return defineWorkflow({
    id: "testgarden-m3-test-generation",
    name: "TestGarden M3 Test Generation",
    description:
      "Autonomous test-generation and verification workflow over the SemVerLite target.",
    version: "1.0.0",
    steps: [
      inputStep("start"),
      toolStep("m3_analyze", analyzeTool),
      toolStep("m3_verify", verifyTool),
      toolStep("m3_summarize", summarizeTool),
      outputStep("finish"),
    ],
  });
}

/** Build an OmegaRuntime whose registry holds the M3 tools. */
export function createM3Runtime(tools: readonly ToolDefinition[]): OmegaRuntime {
  const registry = new ToolRegistry({ validateInput: true });
  for (const tool of tools) registry.register(tool);
  return new OmegaRuntime({ tools: registry, autoTracing: false });
}

/** Tally the task store into an {@link M3Summary} for the given catalog tasks. */
export function summarizeStore(
  tasks: readonly TestTaskDefinition[],
  store: M3TaskStore,
): M3Summary {
  let verified = 0;
  let failed = 0;
  let rejected = 0;
  let timeout = 0;
  let error = 0;
  let pending = 0;
  const outcomes: VerificationOutcome[] = [];
  for (const task of tasks) {
    const record = store.load(task.id);
    if (record === undefined || record.status === "pending" || record.status === "verifying") {
      pending += 1;
      continue;
    }
    if (record.outcome !== undefined) outcomes.push(record.outcome);
    switch (record.status) {
      case "verified":
        verified += 1;
        break;
      case "failed":
        failed += 1;
        break;
      case "rejected":
        rejected += 1;
        break;
      case "timeout":
        timeout += 1;
        break;
      case "error":
        error += 1;
        break;
      default:
        pending += 1;
        break;
    }
  }
  return {
    total: tasks.length,
    verified,
    failed,
    rejected,
    timeout,
    error,
    pending,
    allVerified: pending === 0 && verified === tasks.length && tasks.length > 0,
    outcomes,
  };
}

/**
 * Run the M3 workflow under Omega. Returns the aggregated summary read from the
 * durable task store (the source of truth), so the result is correct even if a
 * previous run was interrupted and this one recovered some tasks.
 */
export async function executeM3(ctx: M3Context): Promise<M3Summary> {
  const tools = createM3Tools(ctx);
  const workflow = defineM3Workflow(tools);
  const runtime = createM3Runtime(tools);
  const runner = new AgentWorkflowRunner({
    runtime,
    journal: false,
    durability: "sync",
  });
  ctx.evidence.record({ event: "run.started", detail: "M3 workflow starting" });
  const output = await runner.run(workflow.workflow, { input: {} });
  ctx.evidence.record({
    event: "run.finished",
    status: output.status,
    detail: `omega run status=${output.status}`,
  });
  // A non-succeeded Omega run is a real failure; surface it instead of silently
  // returning a partial summary. Task-level pytest failures are data (recorded in
  // the store), not run failures, so they do not reach this branch.
  if (output.status !== "succeeded") {
    const details = output.steps
      .filter((step) => step.status === "failed" || step.status === "waiting")
      .map(
        (step) =>
          `${step.nodeId}=${step.status}${step.error !== undefined ? `: ${step.error}` : ""}`,
      );
    throw new Error(
      `M3 workflow run ended with status=${output.status}${
        details.length > 0 ? ` [${details.join("; ")}]` : ""
      }`,
    );
  }
  return summarizeStore(ctx.source.listTasks(), ctx.store);
}

export { createEvidenceLogger };
export type { M3Summary, TaskRecord, TerminalTaskStatus };