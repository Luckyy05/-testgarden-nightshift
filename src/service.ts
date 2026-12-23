import { join } from "node:path";
import { AgentWorkflowRunner, OmegaRuntime, ToolRegistry } from "@future-agi/omega-core";
import type {
  AgentWorkflowCheckpoint,
  AgentWorkflowRunOutput,
  AgentWorkflowStepResult,
  JsonValue,
} from "@future-agi/omega-core";
import { createTimestampedLogger } from "./logging.js";
import type { TimestampedLogger } from "./logging.js";
import { DurableRunStore, createExecutionRecorder, newLineageId } from "./store.js";
import type { DurableRunState, ExecutionRecorder } from "./store.js";
import { DEFAULT_WORKFLOW_INPUT, createNightshiftTools, defineTestGardenWorkflow } from "./workflow.js";

/** Options shared by the run and resume entry points. */
export interface ServiceOptions {
  readonly dataDir: string;
  /** Stop the run cleanly (drain) once this many superstep checkpoints have been recorded. */
  readonly drainAfterSuperstep?: number;
}

/** The outcome of a run or resume, for the CLI and the tests. */
export interface RunOutcome {
  readonly status: "succeeded" | "waiting" | "failed" | "none";
  readonly lineageId: string;
  readonly runId: string;
  readonly steps: number;
  readonly checkpoints: number;
  /** The final workflow output (the output node's value), when the run produced one. */
  readonly output?: JsonValue;
}

/** Build an OmegaRuntime whose tool registry holds the recorder-wrapped deterministic tools. */
export function createOmegaRuntime(recorder?: ExecutionRecorder): OmegaRuntime {
  const registry = new ToolRegistry({ validateInput: true });
  for (const tool of createNightshiftTools(recorder)) registry.register(tool);
  // autoTracing:false keeps the runtime explicitly local: no OTLP/telemetry export, no credentials.
  return new OmegaRuntime({ tools: registry, autoTracing: false });
}

/** The mutable working view of a durable run line while a run or resume is in progress. */
interface MutableRunState {
  version: 1;
  lineageId: string;
  workflowId: string;
  status: DurableRunState["status"];
  input: unknown;
  lineage: string[];
  runId: string;
  traceId: string;
  steps: AgentWorkflowStepResult[];
  checkpoints: AgentWorkflowCheckpoint[];
  output?: unknown;
  createdAt: string;
  updatedAt: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function saveState(store: DurableRunStore, state: MutableRunState): void {
  state.updatedAt = nowIso();
  store.save(state);
}

/**
 * Wire an `AgentWorkflowRunner` that logs every workflow event with a timestamp and durably saves the
 * run state at every checkpoint (`durability: "sync"` waits for each write before the next round).
 */
function wireRunner(
  options: ServiceOptions,
  logger: TimestampedLogger,
  store: DurableRunStore,
  recorder: ExecutionRecorder,
  state: MutableRunState,
): { runner: AgentWorkflowRunner; drain: AbortController } {
  const drain = new AbortController();
  let checkpointsSeen = 0;

  const runner = new AgentWorkflowRunner({
    runtime: createOmegaRuntime(recorder),
    // The tasks are pure and checkpointed, so a tool journal adds nothing for M1.
    journal: false,
    durability: "sync",
    onEvent: (event) => {
      try {
        logger.log(`workflow event: ${event.kind}`, {
          event: event.kind,
          eventTimestamp: event.timestamp,
          lineageId: state.lineageId,
          runId: event.workflowRunId,
          ...(event.nodeId !== undefined ? { nodeId: event.nodeId } : {}),
          ...(event.superstep !== undefined ? { superstep: event.superstep } : {}),
          ...(event.step !== undefined ? { stepStatus: event.step.status, stepNodeId: event.step.nodeId } : {}),
          ...(event.error !== undefined ? { error: event.error } : {}),
        });
        if (event.kind === "workflow.step.finished" || event.kind === "workflow.step.failed") {
          if (event.step !== undefined) {
            state.steps.push(event.step);
            saveState(store, state);
          }
        }
        if (event.kind === "workflow.checkpointed") {
          checkpointsSeen += 1;
          if (options.drainAfterSuperstep !== undefined && checkpointsSeen >= options.drainAfterSuperstep) {
            drain.abort();
          }
        }
      } catch {
        // A throwing onEvent handler fails the run; never let logging break the workflow.
      }
    },
    onCheckpoint: async (checkpoint, context) => {
      state.checkpoints.push(checkpoint);
      state.runId = context.workflowRunId;
      state.traceId = context.traceId;
      state.workflowId = context.workflowId;
      state.status = "running";
      saveState(store, state);
      logger.log("checkpoint saved", {
        lineageId: state.lineageId,
        checkpointId: checkpoint.id,
        phase: checkpoint.phase,
        superstep: checkpoint.superstep,
        completedNodeIds: checkpoint.completedNodeIds,
      });
    },
  });

  return { runner, drain };
}

/** Persist the terminal run state and build the outcome. */
function finalize(
  store: DurableRunStore,
  logger: TimestampedLogger,
  state: MutableRunState,
  output: AgentWorkflowRunOutput,
): RunOutcome {
  const status: DurableRunState["status"] =
    output.status === "succeeded" ? "succeeded" : output.status === "waiting" ? "waiting" : "failed";
  state.status = status;
  state.lineage.push(output.id);
  state.runId = output.id;
  state.traceId = output.traceId;
  state.steps = [...output.steps];
  state.checkpoints = [...output.checkpoints];
  state.output = output.output;
  saveState(store, state);
  logger.log("workflow run finished", {
    lineageId: state.lineageId,
    runId: output.id,
    status: output.status,
    supersteps: output.supersteps,
    steps: output.steps.length,
    checkpoints: output.checkpoints.length,
  });
  return {
    status,
    lineageId: state.lineageId,
    runId: output.id,
    steps: output.steps.length,
    checkpoints: output.checkpoints.length,
    output: output.output as JsonValue,
  };
}

/** Run interruptibly: abort the drain when SIGINT arrives, then always detach the handler. */
async function runInterruptibly(
  drain: AbortController,
  body: () => Promise<AgentWorkflowRunOutput>,
): Promise<AgentWorkflowRunOutput> {
  const onSigint = (): void => drain.abort();
  process.on("SIGINT", onSigint);
  try {
    return await body();
  } finally {
    process.off("SIGINT", onSigint);
  }
}

/** Start the M1 workflow from the beginning, durably checkpointing as it goes. */
export async function executeRun(options: ServiceOptions): Promise<RunOutcome> {
  const { dataDir } = options;
  const logger = createTimestampedLogger(join(dataDir, "logs", "workflow.log"));
  const store = new DurableRunStore(dataDir);
  const recorder = createExecutionRecorder(join(dataDir, "logs", "task-executions.jsonl"));
  const defined = defineTestGardenWorkflow();
  const state: MutableRunState = {
    version: 1,
    lineageId: newLineageId(),
    workflowId: defined.workflow.id,
    status: "running",
    input: DEFAULT_WORKFLOW_INPUT,
    lineage: [],
    runId: "",
    traceId: "",
    steps: [],
    checkpoints: [],
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  const { runner, drain } = wireRunner(options, logger, store, recorder, state);

  logger.log("workflow run started", {
    lineageId: state.lineageId,
    workflowId: state.workflowId,
    drainAfterSuperstep: options.drainAfterSuperstep ?? null,
  });
  const output = await runInterruptibly(drain, () =>
    runner.run(defined.workflow, { input: DEFAULT_WORKFLOW_INPUT, drain: drain.signal }),
  );
  return finalize(store, logger, state, output);
}

/**
 * Resume the newest unfinished run from its last durable checkpoint. Completed nodes are not re-run.
 * Returns a `none` outcome when there is nothing to resume.
 */
export async function executeResume(options: ServiceOptions): Promise<RunOutcome> {
  const { dataDir } = options;
  const logger = createTimestampedLogger(join(dataDir, "logs", "workflow.log"));
  const store = new DurableRunStore(dataDir);
  const saved = store.findResumable();
  if (saved === undefined) {
    logger.log("resume requested but no resumable run found", { dataDir });
    return { status: "none", lineageId: "", runId: "", steps: 0, checkpoints: 0 };
  }

  const recorder = createExecutionRecorder(join(dataDir, "logs", "task-executions.jsonl"));
  const defined = defineTestGardenWorkflow();
  const checkpoint = saved.checkpoints[saved.checkpoints.length - 1];
  const state: MutableRunState = {
    version: 1,
    lineageId: saved.lineageId,
    workflowId: saved.workflowId,
    status: "running",
    input: saved.input,
    lineage: [...saved.lineage],
    runId: saved.runId,
    traceId: saved.traceId,
    steps: [...saved.steps],
    checkpoints: [...saved.checkpoints],
    output: saved.output,
    createdAt: saved.createdAt,
    updatedAt: nowIso(),
  };
  const { runner, drain } = wireRunner(options, logger, store, recorder, state);

  logger.log("workflow resume started", {
    lineageId: saved.lineageId,
    resumedFromRunId: saved.runId,
    checkpointId: checkpoint.id,
    completedNodeIds: checkpoint.completedNodeIds,
  });
  const output = await runInterruptibly(drain, () =>
    runner.resume(
      defined.workflow,
      { input: saved.input as JsonValue },
      {
        checkpoint,
        // previousSteps is intentionally omitted so Omega defaults it to the steps
        // the checkpoint records. The event-accumulated saved.steps can include a
        // step that was recorded but not yet checkpointed when the process died;
        // that step re-runs on resume, and carrying the stale record would list it
        // twice in the resumed output.
        previousCheckpoints: saved.checkpoints,
        runId: saved.runId,
      },
    ),
  );
  return finalize(store, logger, state, output);
}