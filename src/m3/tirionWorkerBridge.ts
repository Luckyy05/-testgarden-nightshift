/**
 * Tirion worker bridge — the stdin↔`--prompt` adapter of the Omega→Tirion
 * integration.
 *
 * Omega's `CommandSubagentRunner` feeds a subagent task to the child process
 * through **stdin** (`stdin = input.stdin ?? input.task`), but the Tirion CLI
 * takes its headless prompt only from `--prompt <text>` (or `--prompt @path`).
 * This tiny program is the bridge between the two worlds:
 *
 *   1. read the whole task from process.stdin (Omega's subagent task);
 *   2. read Tirion configuration from environment variables (set by
 *      `TirionCliWorker` through the subagent profile's `env`);
 *   3. spawn the Tirion command with an args array — no shell — ending in
 *      `--prompt <task>` as ONE argv element, so Windows quoting cannot mangle
 *      the task text;
 *   4. stream the child's stdout/stderr straight through and exit with the
 *      child's exit code.
 *
 * Environment configuration (all optional except the default command; none of
 * these are ever secrets — provider profiles and model names are config):
 *
 *   - `TIRION_COMMAND`        the Tirion executable (default: `tirion`)
 *   - `TIRION_PROVIDER_PROFILE`  passed as `--build-provider-profile <name>`
 *   - `TIRION_BASE_MODEL`        passed as `--build-base-model <model>`
 *   - `TIRION_MODE`              passed as `--mode <mode>`
 *   - `TIRION_TIMEOUT_SEC`       passed as `--timeout <sec>` AND enforced here
 *                              as a backstop kill (exit code 143, matching
 *                              Tirion's own timeout exit code)
 *   - `TIRION_EXTRA_ARGS`     extra argv tokens, placed BEFORE the built-in
 *                              flags. They are quoted-string aware. Putting
 *                              them first lets a stubbed worker name its own
 *                              entry point (e.g. a Node script run via
 *                              `TIRION_COMMAND=node`), which is how the tests
 *                              in `test/m3-tirionWorker.test.ts` exercise this
 *                              wiring without ever invoking real Tirion.
 *
 * Exit codes:
 *   - the child's exit code (Tirion: 0 ok, 1 failed, 2 usage, 3 not found,
 *     75 provider unreachable, 130 SIGINT, 143 timeout);
 *   - 143 when this bridge's own `TIRION_TIMEOUT_SEC` backstop fires;
 *   - 127 with a `TIRION_BRIDGE_SPAWN_FAILED:` stderr marker when the Tirion
 *     command cannot be spawned at all (the worker maps that to `error`).
 *
 * This file compiles to `dist/src/m3/tirionWorkerBridge.js` and is executed as
 * `node <that file>` by the subagent profile built in `./tirionWorker.ts`.
 * Importing it from tests is safe: the entry point only runs when this module
 * is the process's main script.
 */

import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Exit code this bridge uses when the Tirion command cannot be spawned. */
export const BRIDGE_SPAWN_FAILURE_EXIT_CODE = 127;

/** Marker prefix on stderr for spawn failures; the worker recognises it. */
export const BRIDGE_SPAWN_FAILURE_MARKER = "TIRION_BRIDGE_SPAWN_FAILED:";

/** Exit code mirroring Tirion's own timeout/termination code (SIGTERM). */
export const TIRION_TIMEOUT_EXIT_CODE = 143;

/** Default Tirion executable when `TIRION_COMMAND` is unset. */
export const DEFAULT_TIRION_COMMAND = "tirion";

/** Configuration assembled from environment variables (see module docs). */
export interface TirionBridgeConfig {
  /** The task text read from stdin; becomes the single `--prompt` value. */
  readonly task: string;
  readonly providerProfile?: string;
  readonly baseModel?: string;
  readonly mode?: string;
  /** Wall-clock budget in whole seconds; `0`/absent disables both flags. */
  readonly timeoutSec?: number;
  /** Pre-tokenized extra argv (from `TIRION_EXTRA_ARGS`), placed first. */
  readonly extraArgs?: readonly string[];
}

/**
 * Split a `TIRION_EXTRA_ARGS` string into argv tokens. Whitespace separates
 * tokens; single and double quotes group them; inside double quotes a
 * backslash escapes only `"` and `\` (so Windows paths keep their backslashes
 * when quoted). An unterminated quote is closed leniently at end of string.
 */
export function tokenizeExtraArgs(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let started = false;
  let quote: '"' | "'" | undefined;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i] as string;
    if (quote !== undefined) {
      if (ch === quote) {
        quote = undefined;
      } else if (ch === "\\" && quote === '"' && i + 1 < raw.length) {
        const next = raw[i + 1] as string;
        if (next === '"' || next === "\\") {
          current += next;
          i += 1;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
    } else {
      current += ch;
      started = true;
    }
  }
  if (started) tokens.push(current);
  return tokens;
}

/**
 * Assemble the argv for the Tirion command. Order matters:
 *
 *   1. `TIRION_EXTRA_ARGS` tokens first — for real Tirion, flags may appear in
 *      any order; for a stubbed worker (e.g. `TIRION_COMMAND=node`) the extra
 *      token names the script Node must run, so it has to come first;
 *   2. the built-in configuration flags;
 *   3. `--prompt <task>` LAST, with the task as one whole argv element.
 */
export function buildTirionArgs(config: TirionBridgeConfig): string[] {
  const args: string[] = [...(config.extraArgs ?? [])];
  if (config.providerProfile !== undefined && config.providerProfile.length > 0) {
    args.push("--build-provider-profile", config.providerProfile);
  }
  if (config.baseModel !== undefined && config.baseModel.length > 0) {
    args.push("--build-base-model", config.baseModel);
  }
  if (config.mode !== undefined && config.mode.length > 0) {
    args.push("--mode", config.mode);
  }
  if (config.timeoutSec !== undefined && config.timeoutSec > 0) {
    args.push("--timeout", String(config.timeoutSec));
  }
  args.push("--prompt", config.task);
  return args;
}

/** Read the entire stdin as UTF-8 text (Omega's subagent task). */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function envValue(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.length === 0 ? undefined : value;
}

/**
 * Spawn the configured Tirion command, stream its output, and resolve with the
 * bridge's exit code. Never rejects: spawn failures resolve to
 * {@link BRIDGE_SPAWN_FAILURE_EXIT_CODE} with a marker on stderr.
 */
function runTirion(config: TirionBridgeConfig): Promise<number> {
  const command = envValue("TIRION_COMMAND") ?? DEFAULT_TIRION_COMMAND;
  const args = buildTirionArgs(config);
  const timeoutSec = config.timeoutSec ?? 0;
  return new Promise((resolve) => {
    let child;
    try {
      // No shell: the args array is passed verbatim, which is the only safe
      // way to carry arbitrary task text across Windows command lines.
      child = spawn(command, args, {
        cwd: process.cwd(),
        stdio: ["pipe", "inherit", "inherit"],
        windowsHide: true,
      });
    } catch (error) {
      process.stderr.write(
        `${BRIDGE_SPAWN_FAILURE_MARKER} could not start "${command}": ${
          error instanceof Error ? error.message : String(error)
        }\n`,
      );
      resolve(BRIDGE_SPAWN_FAILURE_EXIT_CODE);
      return;
    }

    // Forward the task to the child's stdin too (Tirion itself reads the
    // prompt from `--prompt`, but tools that do read stdin still work).
    // Errors here are ignored: a child that exits without reading stdin must
    // not fail the bridge.
    child.stdin?.on("error", () => {
      /* child gone; its exit code decides the bridge's fate */
    });
    if (child.stdin !== undefined && !child.stdin.destroyed) {
      child.stdin.end(config.task);
    }

    let timedOutByBridge = false;
    const timer =
      timeoutSec > 0
        ? setTimeout(() => {
            timedOutByBridge = true;
            child.kill();
          }, timeoutSec * 1000)
        : undefined;

    child.on("error", (error: Error) => {
      if (timer !== undefined) clearTimeout(timer);
      process.stderr.write(
        `${BRIDGE_SPAWN_FAILURE_MARKER} could not start "${command}": ${error.message}\n`,
      );
      resolve(BRIDGE_SPAWN_FAILURE_EXIT_CODE);
    });
    child.on("close", (code, signal) => {
      if (timer !== undefined) clearTimeout(timer);
      if (timedOutByBridge) {
        resolve(TIRION_TIMEOUT_EXIT_CODE);
        return;
      }
      if (typeof code === "number") {
        resolve(code);
        return;
      }
      // Killed by a signal without our timer: mirror shell conventions.
      resolve(signal === "SIGINT" ? 130 : signal !== undefined ? 143 : 1);
    });
  });
}

async function main(): Promise<number> {
  const task = await readStdin();
  const timeoutRaw = envValue("TIRION_TIMEOUT_SEC");
  let timeoutSec: number | undefined;
  if (timeoutRaw !== undefined) {
    const parsed = Number.parseInt(timeoutRaw, 10);
    timeoutSec = Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  const extraRaw = envValue("TIRION_EXTRA_ARGS");
  return runTirion({
    task,
    providerProfile: envValue("TIRION_PROVIDER_PROFILE"),
    baseModel: envValue("TIRION_BASE_MODEL"),
    mode: envValue("TIRION_MODE"),
    timeoutSec,
    extraArgs: extraRaw !== undefined ? tokenizeExtraArgs(extraRaw) : [],
  });
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  process.argv[1].length > 0 &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      process.stderr.write(
        `${BRIDGE_SPAWN_FAILURE_MARKER} bridge failed: ${
          error instanceof Error ? error.message : String(error)
        }\n`,
      );
      process.exitCode = BRIDGE_SPAWN_FAILURE_EXIT_CODE;
    });
}
