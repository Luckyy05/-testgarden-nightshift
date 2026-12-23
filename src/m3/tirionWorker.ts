/**
 * The Omega→Tirion CLI-worker layer: Omega dispatches a test-generation task
 * to a headless Tirion CLI worker and captures the result.
 *
 * Shape of the chain (all verified against @future-agi/omega-core 1.8.3):
 *
 *   TirionCliWorker.dispatch(task)
 *     → CommandSubagentRunner / SubagentSupervisor.run({ task, profile, sandbox })
 *       → LocalSandbox.run spawns `process.execPath [tirionWorkerBridge.js]`
 *         directly (no shell) and writes `task` to the child's stdin
 *         (omega's runner: `stdin = input.stdin ?? input.task`)
 *         → the bridge reads stdin and spawns the Tirion CLI with
 *           `--prompt <task>` as one argv element (see tirionWorkerBridge.ts)
 *
 * CONFIGURATION SURFACE (no credentials anywhere — provider profiles, model
 * names and modes are plain configuration; API keys belong in the user's own
 * Tirion provider profile, never in this code, env plumbing, logs or evidence):
 *
 *   - `tirionCommand`    → env `TIRION_COMMAND`    (bridge default: `tirion`)
 *   - `providerProfile`  → env `TIRION_PROVIDER_PROFILE` → `--build-provider-profile`
 *   - `baseModel`        → env `TIRION_BASE_MODEL`        → `--build-base-model`
 *   - `mode`             → env `TIRION_MODE`              → `--mode`
 *   - `timeoutMs`        → env `TIRION_TIMEOUT_SEC`       → `--timeout` + bridge backstop
 *   - `extraArgs`        → env `TIRION_EXTRA_ARGS`        → extra argv (also forwarded
 *                          when the host environment already sets that variable)
 *   - `bridgePath`       defaults to the compiled `dist/src/m3/tirionWorkerBridge.js`
 *   - `cwd`              the LocalSandbox root; the bridge (and therefore Tirion)
 *                          runs with this as its working directory
 *   - `sessionStorePath` optional `FileSubagentSessionStore` location; when set,
 *                          dispatch goes through a `SubagentSupervisor` and the
 *                          result carries the persisted session id
 *   - `maxConversations` supervisor concurrency cap for the worker
 *
 * HONEST-VERIFICATION NOTE: live Omega→Tirion dispatch could NOT be exercised in
 * the integration lead's sandbox (nested headless Tirion cannot start there:
 * read-only state dir, unadmitted provider profile, no AF_UNIX ask transport).
 * The wiring is tested against STUBBED worker commands only — see
 * `test/m3-tirionWorker.test.ts`. Real end-to-end verification is deferred to
 * the user's own environment; nothing in this file claims otherwise.
 */

import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CommandSubagentRunner,
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
  createShellSubagentProfile,
} from "@future-agi/omega-core";
import type {
  SubagentProfile,
  SubagentRunResult,
  SubagentSessionRecord,
} from "@future-agi/omega-core";
import {
  BRIDGE_SPAWN_FAILURE_EXIT_CODE,
  BRIDGE_SPAWN_FAILURE_MARKER,
  DEFAULT_TIRION_COMMAND,
  TIRION_TIMEOUT_EXIT_CODE,
} from "./tirionWorkerBridge.js";

/** Result statuses of one Tirion worker dispatch. */
export type TirionWorkerStatus = "succeeded" | "failed" | "timeout" | "error";

/** Configuration of the Tirion CLI worker. Contains no credentials by design. */
export interface TirionWorkerConfig {
  /** Tirion executable; default `tirion` (must be resolvable on the sandbox PATH). */
  readonly tirionCommand?: string;
  /** Tirion provider profile name → `--build-provider-profile`. */
  readonly providerProfile?: string;
  /** Base model name → `--build-base-model`. */
  readonly baseModel?: string;
  /** Tirion mode → `--mode`. */
  readonly mode?: string;
  /**
   * Wall-clock budget for one dispatch in milliseconds. Passed to Tirion as
   * `--timeout <sec>` and enforced twice (bridge backstop + sandbox kill).
   * Default 300000 (5 minutes); a single generated test file fits comfortably.
   */
  readonly timeoutMs?: number;
  /** Path of the compiled bridge script; default resolved next to this module. */
  readonly bridgePath?: string;
  /**
   * Working directory for the bridge and (through it) Tirion; also the
   * LocalSandbox root. Default: the process working directory.
   */
  readonly cwd?: string;
  /**
   * Optional durable session store (a `FileSubagentSessionStore` file). When
   * set, dispatch runs through a `SubagentSupervisor` and every dispatch gets
   * a persisted session record; the result then carries its `sessionId`.
   */
  readonly sessionStorePath?: string;
  /** Supervisor concurrency cap; default is omega's own (20). */
  readonly maxConversations?: number;
  /**
   * Extra argv tokens for the Tirion command (quoted-string aware, see
   * {@link tokenizeExtraArgs} in the bridge). Also read from the host
   * environment variable `TIRION_EXTRA_ARGS` when this is not set. Used by the
   * tests to point the worker at a stub script; in production it is usually
   * empty. Not a secret carrier — only CLI flags.
   */
  readonly extraArgs?: string;
}

/** Normalized result of one dispatch; the worker never throws raw errors. */
export interface TirionWorkerResult {
  readonly status: TirionWorkerStatus;
  /** Exit code of the worker command, or null when it never produced one. */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** True for any timeout flavor (sandbox kill or exit-code-143 backstop). */
  readonly timedOut: boolean;
  readonly durationMs: number;
  /** Subagent run id, or supervisor session id when a session store is set. */
  readonly sessionId?: string;
  /** Short, secret-free explanation of the outcome. */
  readonly detail: string;
}

/** The slice of the worker the generation layer needs; easy to fake in tests. */
export interface TirionDispatchWorker {
  dispatch(task: string): Promise<TirionWorkerResult>;
}

/** Default per-dispatch wall-clock budget (ms). */
export const DEFAULT_TIRION_TIMEOUT_MS = 300_000;

/**
 * Extra headroom (ms) added to the sandbox kill so the bridge's own
 * `TIRION_TIMEOUT_SEC` backstop (and Tirion's `--timeout`) fires first and the
 * result is a clean exit-143 timeout rather than a sandbox kill.
 */
export const BRIDGE_GRACE_MS = 5_000;

/** Resolve the compiled bridge that sits next to this module in `dist`. */
export function resolveDefaultBridgePath(): string {
  return fileURLToPath(new URL("./tirionWorkerBridge.js", import.meta.url));
}

/**
 * Dispatches test-generation tasks to a headless Tirion CLI worker through
 * Omega's subagent machinery (`CommandSubagentRunner`, optionally fronted by a
 * `SubagentSupervisor` with a durable `FileSubagentSessionStore`).
 *
 * The subagent profile runs THIS package's node executable on the compiled
 * bridge (`process.execPath [tirionWorkerBridge.js]`), so Omega's stdin-based
 * task delivery is bridged onto Tirion's `--prompt` flag without a shell
 * anywhere in the chain. `dispatch` maps every omega outcome onto a
 * {@link TirionWorkerResult} and never throws: timeouts, spawn failures, non-zero
 * exits and empty output all come back as clear results.
 */
export class TirionCliWorker implements TirionDispatchWorker {
  /** The subagent profile Omega runs for every dispatch. */
  readonly profile: SubagentProfile;

  private readonly runner: CommandSubagentRunner;
  private readonly sandbox: LocalSandbox;
  private readonly supervisor: SubagentSupervisor | undefined;
  private readonly timeoutMs: number;

  constructor(config: TirionWorkerConfig = {}) {
    const timeoutMs = config.timeoutMs ?? DEFAULT_TIRION_TIMEOUT_MS;
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
      throw new Error(`tirion worker timeoutMs must be a positive integer, got: ${String(config.timeoutMs)}`);
    }
    this.timeoutMs = timeoutMs;

    const cwd = resolve(config.cwd ?? process.cwd());
    if (!existsSync(cwd)) {
      throw new Error(`tirion worker cwd does not exist: ${cwd}`);
    }

    const bridgePath = resolve(config.bridgePath ?? resolveDefaultBridgePath());
    if (!existsSync(bridgePath)) {
      throw new Error(
        `tirion worker bridge not found: ${bridgePath} (build first: npm run build; or set TirionWorkerConfig.bridgePath)`,
      );
    }

    // Environment handed to the bridge. Provider profile / model / mode are
    // configuration, never secrets; nothing here reads credential variables.
    const env: Record<string, string> = {
      TIRION_COMMAND: config.tirionCommand ?? DEFAULT_TIRION_COMMAND,
      TIRION_TIMEOUT_SEC: String(Math.ceil(timeoutMs / 1000)),
    };
    if (config.providerProfile !== undefined) env.TIRION_PROVIDER_PROFILE = config.providerProfile;
    if (config.baseModel !== undefined) env.TIRION_BASE_MODEL = config.baseModel;
    if (config.mode !== undefined) env.TIRION_MODE = config.mode;
    const extraArgs = config.extraArgs ?? process.env.TIRION_EXTRA_ARGS;
    if (extraArgs !== undefined && extraArgs.length > 0) env.TIRION_EXTRA_ARGS = extraArgs;

    this.profile = createShellSubagentProfile({
      id: "testgarden-tirion-cli-worker",
      name: "TestGarden Tirion CLI Worker",
      runtime: "shell",
      // Omega runs node on the bridge; the bridge runs Tirion. Task via stdin.
      command: process.execPath,
      args: [bridgePath],
      env,
      timeoutMs,
      description:
        "Headless Tirion CLI worker: receives the task on stdin and runs the Tirion CLI with --prompt.",
      metadata: { integration: "testgarden-m3", tirionCommand: env.TIRION_COMMAND as string },
    });

    this.runner = new CommandSubagentRunner({ defaultTimeoutMs: timeoutMs });
    // Root the sandbox at the worker cwd; the runner leaves the command cwd at
    // "." (the root), which is where Tirion should operate.
    this.sandbox = new LocalSandbox({ mode: "local", root: cwd });

    if (config.sessionStorePath !== undefined) {
      const storePath = resolve(config.sessionStorePath);
      const store = new FileSubagentSessionStore(storePath);
      this.supervisor = new SubagentSupervisor({
        runner: this.runner,
        store,
        supervisorId: "testgarden-tirion-worker",
        ...(config.maxConversations !== undefined
          ? { maxConcurrent: config.maxConversations }
          : {}),
      });
    }
  }

  /**
   * Dispatch one task to the Tirion worker and capture the result. Resolves
   * with a {@link TirionWorkerResult} for every outcome, including internal
   * failures (which come back as `status: "error"`).
   */
  async dispatch(task: string): Promise<TirionWorkerResult> {
    if (task.trim().length === 0) {
      return {
        status: "error",
        exitCode: null,
        stdout: "",
        stderr: "",
        timedOut: false,
        durationMs: 0,
        detail: "dispatch called with an empty task; Tirion was not invoked",
      };
    }
    // The sandbox kill gets BRIDGE_GRACE_MS of headroom so the bridge's own
    // TIRION_TIMEOUT_SEC backstop (and Tirion's --timeout) produces the clean
    // exit-143 timeout first.
    const runInput = {
      task,
      profile: this.profile,
      sandbox: this.sandbox,
      timeoutMs: this.timeoutMs + BRIDGE_GRACE_MS,
    } as const;
    try {
      if (this.supervisor !== undefined) {
        const session = await this.supervisor.start({ ...runInput });
        const finished = await this.supervisor.wait(session.id);
        return this.mapSession(finished);
      }
      const run = await this.runner.run({ ...runInput });
      return this.mapRun(run);
    } catch (error) {
      return {
        status: "error",
        exitCode: null,
        stdout: "",
        stderr: "",
        timedOut: false,
        durationMs: 0,
        detail: `tirion worker dispatch failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500),
      };
    }
  }

  /** Release supervisor resources (no-op when no session store is configured). */
  dispose(): void {
    this.supervisor?.dispose();
  }

  /** Map a supervisor session record onto the worker result. */
  private mapSession(record: SubagentSessionRecord): TirionWorkerResult {
    const sessionId = record.id;
    if (record.result !== undefined) {
      return { ...this.mapRun(record.result), sessionId };
    }
    return {
      status: "error",
      exitCode: null,
      stdout: "",
      stderr: "",
      timedOut: false,
      durationMs: 0,
      sessionId,
      detail: (record.message ?? record.error ?? `supervisor session ${sessionId} ended without a result`).slice(0, 500),
    };
  }

  /** Map an omega `SubagentRunResult` onto the worker result. */
  private mapRun(run: SubagentRunResult): TirionWorkerResult {
    let status: TirionWorkerStatus;
    let detail: string;
    if (run.timedOut) {
      status = "timeout";
      detail = `tirion worker exceeded its ${String(run.timeoutMs)} ms budget and was killed`;
    } else if (run.cancelled) {
      status = "error";
      detail = "tirion worker run was cancelled";
    } else if (run.status === "succeeded") {
      status = "succeeded";
      detail =
        run.stdout.trim().length === 0
          ? "tirion exited 0 with empty output"
          : run.summary;
    } else if (run.exitCode === TIRION_TIMEOUT_EXIT_CODE) {
      // The bridge backstop (or Tirion itself) ended the run on timeout.
      status = "timeout";
      detail =
        run.stderr.trim().length > 0
          ? run.stderr.trim()
          : `tirion terminated with exit code ${String(TIRION_TIMEOUT_EXIT_CODE)} (timeout)`;
    } else if (
      run.exitCode === BRIDGE_SPAWN_FAILURE_EXIT_CODE &&
      run.stderr.includes(BRIDGE_SPAWN_FAILURE_MARKER)
    ) {
      status = "error";
      const line = run.stderr
        .split("\n")
        .find((entry) => entry.includes(BRIDGE_SPAWN_FAILURE_MARKER));
      detail = (line ?? run.stderr).trim();
    } else {
      status = "failed";
      detail =
        run.stderr.trim().length > 0
          ? run.stderr.trim()
          : run.summary || `tirion exited with code ${String(run.exitCode)}`;
    }
    return {
      status,
      exitCode: run.exitCode,
      stdout: run.stdout,
      stderr: run.stderr,
      timedOut: run.timedOut || status === "timeout",
      durationMs: run.durationMs,
      sessionId: run.id,
      detail: detail.slice(0, 500),
    };
  }
}
