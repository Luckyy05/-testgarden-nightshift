import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * One timestamped execution-evidence record (requirement 7). Records carry
 * task identifiers, status transitions, test results, errors, and elapsed
 * time — and never credentials or environment variables.
 */
export interface EvidenceEvent {
  readonly event: string;
  readonly taskId?: string;
  readonly runId?: string;
  readonly status?: string;
  readonly from?: string;
  readonly to?: string;
  readonly category?: string;
  readonly exitCode?: number | null;
  readonly passed?: number;
  readonly failed?: number;
  readonly errors?: number;
  readonly elapsedMs?: number;
  readonly attempts?: number;
  readonly detail?: string;
}

export interface EvidenceLogger {
  /** Append one JSON evidence line. Never throws (evidence must not fail a run). */
  record(event: EvidenceEvent): void;
  readonly filePath: string;
}

/**
 * Create an append-only, timestamped JSONL evidence logger writing to
 * `<runsDir>/<fileName>`. Every line carries an ISO-8601 `timestamp`.
 */
export function createEvidenceLogger(
  runsDir: string,
  fileName = "m3-evidence.jsonl",
): EvidenceLogger {
  mkdirSync(runsDir, { recursive: true });
  const filePath = join(runsDir, fileName);
  return {
    filePath,
    record(event) {
      const line = { timestamp: new Date().toISOString(), ...event };
      try {
        appendFileSync(filePath, `${JSON.stringify(line)}\n`, "utf8");
      } catch {
        // Observability must never fail a run.
      }
    },
  };
}

/** Read evidence lines back (oldest first); used by tests and `status`. */
export function readEvidence(filePath: string): Array<EvidenceEvent & { timestamp: string }> {
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as EvidenceEvent & { timestamp: string });
}