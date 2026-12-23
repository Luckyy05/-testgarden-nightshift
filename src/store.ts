import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { AgentWorkflowCheckpoint, AgentWorkflowStepResult } from "@future-agi/omega-core";

/** Lifecycle status of a durable run as this project tracks it across processes. */
export type DurableRunStatus = "running" | "waiting" | "succeeded" | "failed";

/**
 * The durable state of one workflow run line: the first run plus every resume of it. Checkpoints and
 * steps are appended as the run progresses and written atomically, so a process that dies mid-run can
 * be resumed from the last durable checkpoint without repeating completed nodes.
 */
export interface DurableRunState {
  readonly version: 1;
  readonly lineageId: string;
  readonly workflowId: string;
  readonly status: DurableRunStatus;
  /** The workflow input, kept so a resume replays the identical run. */
  readonly input: unknown;
  /** Omega run ids in order: the first run, then each resume's own fresh id. */
  readonly lineage: readonly string[];
  /** The most recent Omega run id in this line. */
  readonly runId: string;
  readonly traceId: string;
  readonly steps: readonly AgentWorkflowStepResult[];
  readonly checkpoints: readonly AgentWorkflowCheckpoint[];
  /** The final workflow output, present once the run reached a terminal status. */
  readonly output?: unknown;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** A fresh, unique lineage id for a new run. */
export function newLineageId(): string {
  return `run-${Date.now()}-${randomBytes(3).toString("hex")}`;
}

/**
 * A durable run store backed by one JSON file per run line under `<dataDir>/runs`. Every write goes to
 * a temporary file and is then renamed over the target, so readers never observe a partial file and a
 * process that dies mid-write leaves either the previous good state or the new one, never a mix.
 */
export class DurableRunStore {
  private readonly runsDir: string;

  constructor(readonly dataDir: string) {
    this.runsDir = join(dataDir, "runs");
    mkdirSync(this.runsDir, { recursive: true });
  }

  /** Atomically write the run state (temp file, then rename over the target). */
  save(state: DurableRunState): void {
    const target = join(this.runsDir, `${state.lineageId}.json`);
    const temporary = `${target}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    renameSync(temporary, target);
  }

  /** Load one run line by its lineage id, or undefined when absent or unreadable. */
  load(lineageId: string): DurableRunState | undefined {
    const file = join(this.runsDir, `${lineageId}.json`);
    if (!existsSync(file)) return undefined;
    try {
      return JSON.parse(readFileSync(file, "utf8")) as DurableRunState;
    } catch {
      return undefined;
    }
  }

  /** Every readable run line, newest first by `updatedAt`. Re-reads from disk on each call. */
  list(): DurableRunState[] {
    if (!existsSync(this.runsDir)) return [];
    const states: DurableRunState[] = [];
    for (const name of readdirSync(this.runsDir)) {
      if (!name.endsWith(".json")) continue;
      try {
        states.push(JSON.parse(readFileSync(join(this.runsDir, name), "utf8")) as DurableRunState);
      } catch {
        // Skip a corrupt or partially written file; the newest good state is what matters.
      }
    }
    return states.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  }

  /** The newest run line that can be resumed: not succeeded and holding at least one checkpoint. */
  findResumable(): DurableRunState | undefined {
    return this.list().find((state) => state.status !== "succeeded" && state.checkpoints.length > 0);
  }
}

/** One append-only record of a task execution. */
export interface ExecutionRecord {
  readonly timestamp: string;
  readonly task: string;
  /** SHA-256 (truncated) of the JSON of the task input, to spot repeated inputs. */
  readonly inputDigest: string;
}

/** Append-only recorder of task executions, used to prove no completed task repeats. */
export interface ExecutionRecorder {
  record(task: string, input: unknown): void;
  readonly filePath: string;
}

/** Create an execution recorder appending JSON lines to `filePath`. */
export function createExecutionRecorder(filePath: string): ExecutionRecorder {
  mkdirSync(dirname(filePath), { recursive: true });
  return {
    filePath,
    record(task, input) {
      const digest = createHash("sha256").update(JSON.stringify(input ?? null)).digest("hex").slice(0, 16);
      appendFileSync(
        filePath,
        `${JSON.stringify({ timestamp: new Date().toISOString(), task, inputDigest: digest })}\n`,
        "utf8",
      );
    },
  };
}

/** Read every execution record from `filePath`, oldest first. */
export function readExecutionRecords(filePath: string): ExecutionRecord[] {
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as ExecutionRecord);
}

/** Count execution records by task name. */
export function countExecutionsByTask(records: readonly ExecutionRecord[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const record of records) counts[record.task] = (counts[record.task] ?? 0) + 1;
  return counts;
}