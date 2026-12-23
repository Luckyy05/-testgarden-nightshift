/**
 * Core M3 types: test-generation tasks, their lifecycle, and verification
 * outcomes. Kept dependency-free so both the workflow and the tests can use it.
 */

/** Relative urgency of a test-generation task. */
export type TaskPriority = "high" | "medium" | "low";

/**
 * Lifecycle of one test-generation task.
 *
 * Terminal statuses (`verified`, `failed`, `rejected`, `timeout`, `error`) are
 * not re-run on recovery; `pending` and an orphaned `verifying` are.
 */
export type TaskStatus =
  | "pending"
  | "verifying"
  | "verified"
  | "failed"
  | "rejected"
  | "timeout"
  | "error";

export type TerminalTaskStatus = Extract<
  TaskStatus,
  "verified" | "failed" | "rejected" | "timeout" | "error"
>;

/**
 * How a verification run ended. Distinguishes the failure classes the M3
 * brief requires: assertion failures, infrastructure errors, collection
 * errors, and execution timeouts — plus passes and rejected (invalid or
 * duplicate) generated tests.
 */
export type VerificationCategory =
  | "passed"
  | "assertion"
  | "collection"
  | "infrastructure"
  | "timeout"
  | "invalid"
  | "duplicate";

/** One structured test-generation task (requirement 2). */
export interface TestTaskDefinition {
  /** Unique identifier, e.g. "tg-0001". */
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly priority: TaskPriority;
  readonly acceptanceCriteria: readonly string[];
  /** The SemVerLite module under test, e.g. "semverlite.version". */
  readonly targetModule: string;
  /** pytest file name, relative to the generated-tests directory. */
  readonly artifact: string;
}

/** The result of verifying one task's artifact with a real pytest run. */
export interface VerificationOutcome {
  readonly taskId: string;
  readonly status: TerminalTaskStatus;
  readonly category: VerificationCategory;
  /** pytest exit code, or null when it could not be observed (timeout/spawn error). */
  readonly exitCode: number | null;
  readonly passed: number;
  readonly failed: number;
  readonly errors: number;
  readonly elapsedMs: number;
  /** A short, secret-free excerpt or reason. */
  readonly detail: string;
  /** ISO-8601 timestamp. */
  readonly verifiedAt: string;
}

/** Durable per-task record persisted by the task store. */
export interface TaskRecord {
  readonly taskId: string;
  readonly status: TaskStatus;
  /** How many times verification has been attempted for this task. */
  readonly attempts: number;
  readonly startedAt?: string;
  readonly updatedAt: string;
  readonly outcome?: VerificationOutcome;
}

/** Aggregate result of an M3 workflow run. */
export interface M3Summary {
  readonly total: number;
  readonly verified: number;
  readonly failed: number;
  readonly rejected: number;
  readonly timeout: number;
  readonly error: number;
  readonly pending: number;
  /** True when every task reached a terminal `verified` status. */
  readonly allVerified: boolean;
  readonly outcomes: readonly VerificationOutcome[];
}