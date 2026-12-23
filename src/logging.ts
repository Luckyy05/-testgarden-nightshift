import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * A timestamped JSON-lines logger. Every record is a single JSON object on its own line and always
 * carries an ISO-8601 UTC `timestamp` plus a `message` and any extra fields the caller supplies.
 *
 * Logging is deliberately non-fatal: a write failure is swallowed so observability can never take
 * down a workflow run.
 */
export interface TimestampedLogger {
  /** Append one JSON log line. Never throws. */
  log(message: string, fields?: Readonly<Record<string, unknown>>): void;
  /** The file this logger appends to. */
  readonly filePath: string;
}

/** Create a logger that appends timestamped JSON lines to `filePath`, creating its directory. */
export function createTimestampedLogger(filePath: string): TimestampedLogger {
  mkdirSync(dirname(filePath), { recursive: true });
  return {
    filePath,
    log(message, fields = {}) {
      const record = {
        timestamp: new Date().toISOString(),
        message,
        ...fields,
      };
      try {
        appendFileSync(filePath, `${JSON.stringify(record)}\n`, "utf8");
      } catch {
        // Observability must never fail a run.
      }
    },
  };
}