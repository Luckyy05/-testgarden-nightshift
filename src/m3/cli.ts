import { join, resolve } from "node:path";
import { createDefaultTaskSource } from "./dispatch.js";
import { createEvidenceLogger } from "./evidence.js";
import { M3TaskStore } from "./taskStore.js";
import { executeM3, summarizeStore } from "./workflow.js";
import type { M3Context } from "./workflow.js";
import type { M3Summary } from "./types.js";

const USAGE = [
  "Usage: testgarden-m3 <run|status> [options]",
  "",
  "  run     Execute the M3 test-generation workflow against SemVerLite.",
  "  status  Show persisted task state and the aggregated summary.",
  "",
  "Options:",
  "  --data-dir <dir>        Durable state + evidence (default: .testgarden).",
  "  --target-dir <dir>      Python target dir pytest runs in (default: target).",
  "  --artifacts-dir <dir>   Generated pytest artifacts (default: <target>/generated_tests).",
  "  --python <exe>          Python executable (default: python).",
  "  --timeout <ms>          Per-task pytest budget in ms (default: 60000).",
].join("\n");

interface CliOptions {
  command: "run" | "status";
  dataDir: string;
  targetDir: string;
  artifactsDir: string;
  pythonExecutable: string;
  timeoutMs: number;
}

function parseCli(argv: readonly string[]): CliOptions {
  let command: string | undefined;
  let dataDir = ".testgarden";
  let targetDir = "target";
  let artifactsDir: string | undefined;
  let pythonExecutable = "python";
  let timeoutMs = 60_000;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--data-dir") {
      dataDir = argv[i + 1] ?? dataDir;
      i += 1;
    } else if (arg === "--target-dir") {
      targetDir = argv[i + 1] ?? targetDir;
      i += 1;
    } else if (arg === "--artifacts-dir") {
      artifactsDir = argv[i + 1] ?? artifactsDir;
      i += 1;
    } else if (arg === "--python") {
      pythonExecutable = argv[i + 1] ?? pythonExecutable;
      i += 1;
    } else if (arg === "--timeout") {
      const parsed = Number.parseInt(argv[i + 1] ?? "", 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`--timeout must be a positive integer of milliseconds, got: ${argv[i + 1] ?? ""}`);
      }
      timeoutMs = parsed;
      i += 1;
    } else if (!arg.startsWith("--") && command === undefined) {
      command = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (command !== "run" && command !== "status") {
    throw new Error(`Unknown or missing command: ${command ?? "(none)"}.`);
  }

  const resolvedTarget = resolve(targetDir);
  return {
    command,
    dataDir: resolve(dataDir),
    targetDir: resolvedTarget,
    artifactsDir: resolve(artifactsDir ?? join(resolvedTarget, "generated_tests")),
    pythonExecutable,
    timeoutMs,
  };
}

function buildContext(options: CliOptions): M3Context {
  return {
    source: createDefaultTaskSource(options.artifactsDir),
    store: new M3TaskStore(options.dataDir),
    evidence: createEvidenceLogger(join(options.dataDir, "runs")),
    targetDir: options.targetDir,
    artifactsDir: options.artifactsDir,
    pythonExecutable: options.pythonExecutable,
    timeoutMs: options.timeoutMs,
  };
}

function printSummary(summary: M3Summary): void {
  console.log(
    `M3 summary: total=${summary.total} verified=${summary.verified} failed=${summary.failed} rejected=${summary.rejected} timeout=${summary.timeout} error=${summary.error} pending=${summary.pending} allVerified=${summary.allVerified}`,
  );
  for (const outcome of summary.outcomes) {
    console.log(
      `  ${outcome.taskId}: ${outcome.status}/${outcome.category} exit=${String(outcome.exitCode)} passed=${outcome.passed} failed=${outcome.failed} errors=${outcome.errors} ${outcome.elapsedMs}ms`,
    );
  }
}

async function main(): Promise<number> {
  const options = parseCli(process.argv.slice(2));
  const ctx = buildContext(options);
  if (options.command === "run") {
    const summary = await executeM3(ctx);
    printSummary(summary);
    return summary.allVerified ? 0 : 1;
  }
  const summary = summarizeStore(ctx.source.listTasks(), ctx.store);
  printSummary(summary);
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });