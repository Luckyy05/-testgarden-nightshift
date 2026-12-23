import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TaskRecord, TaskStatus, TerminalTaskStatus, VerificationOutcome } from "./types.js";

const TERMINAL_STATUSES: readonly TaskStatus[] = [
  "verified",
  "failed",
  "rejected",
  "timeout",
  "error",
];

/** True when a status is terminal (will not be re-run on recovery). */
export function isTerminalStatus(status: TaskStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/**
 * Durable per-task state: one JSON file per task under `<dataDir>/m3/tasks`.
 *
 * Reuses the M1 recovery mechanism (requirement 6): atomic temp-file+rename
 * writes, so a reader never sees a partial record, and on restart terminal
 * tasks are skipped while an orphaned `verifying` task (one whose process died
 * mid-verification) is re-run. This gives per-task interruption recovery
 * independent of Omega's superstep checkpoints.
 */
export class M3TaskStore {
  private readonly tasksDir: string;

  constructor(readonly dataDir: string) {
    this.tasksDir = join(dataDir, "m3", "tasks");
    mkdirSync(this.tasksDir, { recursive: true });
  }

  private fileFor(taskId: string): string {
    return join(this.tasksDir, `${taskId}.json`);
  }

  /** Load one task record, or undefined when absent/unreadable. */
  load(taskId: string): TaskRecord | undefined {
    const file = this.fileFor(taskId);
    if (!existsSync(file)) return undefined;
    try {
      return JSON.parse(readFileSync(file, "utf8")) as TaskRecord;
    } catch {
      return undefined;
    }
  }

  /** Atomically persist a task record. */
  save(record: TaskRecord): void {
    const target = this.fileFor(record.taskId);
    const temporary = `${target}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    renameSync(temporary, target);
  }

  /** Every stored task record, sorted by id. Re-reads from disk each call. */
  list(): TaskRecord[] {
    if (!existsSync(this.tasksDir)) return [];
    const records: TaskRecord[] = [];
    for (const name of readdirSync(this.tasksDir)) {
      if (!name.endsWith(".json")) continue;
      try {
        records.push(
          JSON.parse(readFileSync(join(this.tasksDir, name), "utf8")) as TaskRecord,
        );
      } catch {
        // Skip a corrupt or partially written file.
      }
    }
    return records.sort((a, b) => a.taskId.localeCompare(b.taskId));
  }

  /** Mark a task `verifying` before running it (attempts is incremented). */
  markVerifying(taskId: string, attempts: number): TaskRecord {
    const previous = this.load(taskId);
    const record: TaskRecord = {
      taskId,
      status: "verifying",
      attempts,
      startedAt: previous?.startedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.save(record);
    return record;
  }

  /** Record a terminal outcome for a task. */
  complete(
    taskId: string,
    attempts: number,
    status: TerminalTaskStatus,
    outcome: VerificationOutcome,
  ): TaskRecord {
    const previous = this.load(taskId);
    const record: TaskRecord = {
      taskId,
      status,
      attempts,
      startedAt: previous?.startedAt ?? outcome.verifiedAt,
      updatedAt: new Date().toISOString(),
      outcome,
    };
    this.save(record);
    return record;
  }

  /** True when a task still needs (re)running: absent or not in a terminal status. */
  needsRun(taskId: string): boolean {
    const record = this.load(taskId);
    return record === undefined || !isTerminalStatus(record.status);
  }

  /** Attempts recorded so far (0 when the task has never been seen). */
  attempts(taskId: string): number {
    return this.load(taskId)?.attempts ?? 0;
  }
}