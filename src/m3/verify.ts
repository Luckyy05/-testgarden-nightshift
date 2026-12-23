import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import type { TerminalTaskStatus, VerificationCategory, VerificationOutcome } from "./types.js";

/** Options for one artifact verification. */
export interface VerifyOptions {
  readonly taskId: string;
  /** Working directory for pytest (the target dir: has pytest.ini + semverlite). */
  readonly cwd: string;
  /** Path to the pytest artifact file. */
  readonly artifactPath: string;
  /** Wall-clock budget; exceeding it kills pytest and yields a `timeout`. Default 60000. */
  readonly timeoutMs?: number;
  /** Python executable. Default "python". */
  readonly pythonExecutable?: string;
}

/** Raw result of a pytest invocation. */
export interface RawVerifyResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly spawnError?: string;
}

export interface Classification {
  readonly status: TerminalTaskStatus;
  readonly category: VerificationCategory;
  readonly detail: string;
}

const DEFAULT_TIMEOUT_MS = 60_000;

/** Parse pytest's summary counts (passed/failed/errors) from its output. */
export function parseCounts(output: string): { passed: number; failed: number; errors: number } {
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const summary = lines.length > 0 ? lines[lines.length - 1] : "";
  const source = /passed|failed|error|no tests ran/.test(summary) ? summary : output;
  const passed = /(\d+) passed/.exec(source)?.[1];
  const failed = /(\d+) failed/.exec(source)?.[1];
  const errors = /(\d+) errors?\b/.exec(source)?.[1];
  return {
    passed: passed === undefined ? 0 : Number(passed),
    failed: failed === undefined ? 0 : Number(failed),
    errors: errors === undefined ? 0 : Number(errors),
  };
}

/** A short, secret-free one-line summary of pytest output. */
function summaryLine(output: string): string {
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const summary = lines.find((line) => /\d+ (passed|failed|error)|no tests ran/.test(line));
  const chosen = summary ?? (lines.length > 0 ? lines[lines.length - 1] : "");
  return chosen.slice(0, 300);
}

/**
 * Classify a raw pytest result into a terminal status + category, distinguishing
 * assertion failures, collection errors, infrastructure errors, timeouts, and
 * invalid (no-tests) artifacts (requirement 5).
 */
export function classify(raw: RawVerifyResult, timeoutMs: number): Classification {
  if (raw.timedOut) {
    return { status: "timeout", category: "timeout", detail: `pytest exceeded the ${timeoutMs} ms budget and was killed` };
  }
  if (raw.spawnError !== undefined) {
    return { status: "error", category: "infrastructure", detail: raw.spawnError };
  }
  const output = `${raw.stdout}\n${raw.stderr}`;
  const counts = parseCounts(output);
  const exit = raw.exitCode;

  if (exit === 5 || /no tests ran/i.test(output)) {
    return { status: "rejected", category: "invalid", detail: "no tests were collected from the artifact" };
  }
  if (exit === 2) {
    return { status: "error", category: "collection", detail: summaryLine(output) };
  }
  if (exit === 3 || exit === 4) {
    return { status: "error", category: "infrastructure", detail: summaryLine(output) };
  }
  if (exit === 1) {
    if (counts.errors > 0 && counts.failed === 0) {
      return { status: "error", category: "collection", detail: summaryLine(output) };
    }
    return { status: "failed", category: "assertion", detail: summaryLine(output) };
  }
  if (exit === 0) {
    if (counts.passed > 0) {
      return { status: "verified", category: "passed", detail: summaryLine(output) };
    }
    return { status: "error", category: "infrastructure", detail: "pytest exited 0 without reporting tests" };
  }
  return { status: "error", category: "infrastructure", detail: `unexpected pytest exit code ${String(exit)}` };
}

/** Run pytest on one artifact, capturing exit code + output and enforcing a timeout. */
export function runPytest(opts: VerifyOptions): Promise<RawVerifyResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const python = opts.pythonExecutable ?? "python";
  return new Promise((resolve) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    const child = spawn(
      python,
      ["-m", "pytest", opts.artifactPath, "-q", "--no-header", "-p", "no:cacheprovider"],
      { cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"] },
    );
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      resolve({ exitCode: null, stdout, stderr, timedOut: true });
    }, timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: null, stdout, stderr, timedOut: false, spawnError: error.message });
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr, timedOut: false });
    });
  });
}

/**
 * Verify one artifact with a real pytest run and produce a {@link VerificationOutcome}.
 * Never modifies the target's production code; the artifact is run as-is.
 */
export async function verifyArtifact(opts: VerifyOptions): Promise<VerificationOutcome> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const startedAt = Date.now();
  const verifiedAt = new Date(startedAt).toISOString();

  if (!existsSync(opts.artifactPath)) {
    return {
      taskId: opts.taskId,
      status: "rejected",
      category: "invalid",
      exitCode: null,
      passed: 0,
      failed: 0,
      errors: 0,
      elapsedMs: Date.now() - startedAt,
      detail: `artifact not found: ${opts.artifactPath}`,
      verifiedAt,
    };
  }

  const raw = await runPytest({ ...opts, timeoutMs });
  const counts = parseCounts(`${raw.stdout}\n${raw.stderr}`);
  const classification = classify(raw, timeoutMs);
  return {
    taskId: opts.taskId,
    status: classification.status,
    category: classification.category,
    exitCode: raw.exitCode,
    passed: counts.passed,
    failed: counts.failed,
    errors: counts.errors,
    elapsedMs: Date.now() - startedAt,
    detail: classification.detail,
    verifiedAt: new Date().toISOString(),
  };
}