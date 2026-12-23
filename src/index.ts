import type { JsonValue } from "@future-agi/omega-core";
import { DurableRunStore } from "./store.js";
import { executeResume, executeRun } from "./service.js";
import type { RunOutcome } from "./service.js";

interface CliOptions {
  command: "run" | "resume" | "status";
  dataDir: string;
  drainAfterSuperstep?: number;
}

const USAGE = [
  "Usage: testgarden <run|resume|status> [--data-dir <dir>] [--drain-after <n>]",
  "",
  "  run     Start the M1 workflow from the beginning.",
  "  resume  Resume the newest unfinished run from its durable checkpoint.",
  "  status  List stored run lines.",
  "",
  "Options:",
  "  --data-dir <dir>   Directory for durable state and logs (default: .testgarden).",
  "  --drain-after <n>  Stop the run cleanly after n superstep checkpoints (interruption hook).",
].join("\n");

function parseCli(argv: readonly string[]): CliOptions {
  let command: string | undefined;
  let dataDir = ".testgarden";
  let drainAfterSuperstep: number | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--data-dir") {
      dataDir = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--drain-after") {
      const raw = argv[i + 1] ?? "";
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`--drain-after must be a positive integer, got: ${raw}`);
      }
      drainAfterSuperstep = parsed;
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (!arg.startsWith("--") && command === undefined) {
      command = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (command !== "run" && command !== "resume" && command !== "status") {
    throw new Error(`Unknown or missing command: ${command ?? "(none)"}.`);
  }
  return { command, dataDir, drainAfterSuperstep };
}

/** Pull the report headline out of the output node's value, when present. */
function extractHeadline(output: JsonValue | undefined): string | undefined {
  if (typeof output !== "object" || output === null) return undefined;
  const content = (output as Record<string, unknown>)["content"];
  if (typeof content === "object" && content !== null) {
    const headline = (content as Record<string, unknown>)["headline"];
    if (typeof headline === "string") return headline;
  }
  return undefined;
}

function reportOutcome(outcome: RunOutcome): void {
  console.log(
    `${outcome.status}: lineage=${outcome.lineageId} run=${outcome.runId} steps=${outcome.steps} checkpoints=${outcome.checkpoints}`,
  );
  const headline = extractHeadline(outcome.output);
  if (headline !== undefined) console.log(headline);
}

async function main(): Promise<number> {
  const options = parseCli(process.argv.slice(2));
  switch (options.command) {
    case "run": {
      const outcome = await executeRun({
        dataDir: options.dataDir,
        drainAfterSuperstep: options.drainAfterSuperstep,
      });
      reportOutcome(outcome);
      return outcome.status === "failed" ? 1 : 0;
    }
    case "resume": {
      const outcome = await executeResume({ dataDir: options.dataDir });
      if (outcome.status === "none") {
        console.error(`No resumable run found in ${options.dataDir}.`);
        return 2;
      }
      reportOutcome(outcome);
      return outcome.status === "failed" ? 1 : 0;
    }
    case "status": {
      const states = new DurableRunStore(options.dataDir).list();
      if (states.length === 0) {
        console.log(`No run lines stored in ${options.dataDir}.`);
        return 0;
      }
      for (const state of states) {
        console.log(
          `${state.lineageId}  status=${state.status}  run=${state.runId}  steps=${state.steps.length}  checkpoints=${state.checkpoints.length}  updated=${state.updatedAt}`,
        );
      }
      return 0;
    }
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });