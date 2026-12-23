/**
 * Minimal, OPT-IN integration of Tirion generation into the existing M3
 * verify workflow. Nothing here runs unless a caller explicitly invokes it —
 * the shipped workflow (`src/m3/workflow.ts`, `src/m3/cli.ts`) and its tests
 * are untouched and keep using on-disk artifacts.
 *
 * HOW IT FEEDS THE EXISTING VERIFIER (documented, not live-verified here):
 *
 *   1. `generateArtifactWithTirion(task, worker)` dispatches a "write a pytest
 *      test for this gap" prompt to the Tirion CLI worker (see
 *      `./tirionWorker.ts`) and returns the generated test text.
 *   2. A caller would write `outcome.content` to
 *      `join(artifactsDir, task.artifact)` — the very file the existing
 *      `ArtifactTestTaskSource` reads (`src/m3/dispatch.ts`).
 *   3. The existing `m3_verify` tool then runs the real pytest verification
 *      (`src/m3/verify.ts`) over that artifact and records the outcome in the
 *      durable `M3TaskStore` + evidence log, exactly as for hand-written
 *      artifacts. Terminal statuses are never re-run on recovery.
 *
 * LIVE-VERIFICATION STATUS: the dispatch wiring is tested with STUBBED worker
 * commands only (`test/m3-tirionWorker.test.ts`); real Omega→Tirion dispatch
 * could not be exercised in the integration lead's sandbox and is deferred to
 * the user's own environment. This module deliberately does not pretend
 * otherwise.
 */

import type { TirionDispatchWorker, TirionWorkerResult } from "./tirionWorker.js";
import type { TestTaskDefinition } from "./types.js";

/** Outcome of one Tirion generation attempt. */
export type TirionGenerationOutcome =
  | {
      readonly ok: true;
      /** The generated pytest source (worker stdout, trimmed). */
      readonly content: string;
      /** Worker/subagent session id, when one was produced. */
      readonly sessionId?: string;
      readonly status: TirionWorkerResult["status"];
      readonly detail: string;
    }
  | {
      readonly ok: false;
      /** Short, secret-free reason the generation did not yield test text. */
      readonly reason: string;
      readonly detail?: string;
      readonly status?: TirionWorkerResult["status"];
      readonly sessionId?: string;
    };

/**
 * Build the test-generation prompt for one catalog task. The prompt asks for
 * ONLY pytest source so the worker's stdout can be fed to the verifier as the
 * artifact file verbatim.
 */
export function buildTestGenerationPrompt(task: TestTaskDefinition): string {
  const lines: string[] = [
    "Write one pytest test module that closes the following test-coverage gap.",
    "",
    `Task id: ${task.id}`,
    `Title: ${task.title}`,
    `Target module under test: ${task.targetModule}`,
    `Priority: ${task.priority}`,
    "",
    "Description:",
    task.description,
    "",
    "Acceptance criteria:",
    ...task.acceptanceCriteria.map((criterion, index) => `${String(index + 1)}. ${criterion}`),
    "",
    "Output requirements:",
    "- Respond with ONLY the complete pytest source code of the test module.",
    "- No explanations, no markdown code fences, no surrounding prose.",
    "- Import the target module and write plain test functions using asserts.",
    `- The verification harness saves your response to "${task.artifact}" and runs it with pytest.`,
  ];
  return lines.join("\n");
}

/**
 * Dispatch one test-generation task to a Tirion CLI worker and return the
 * generated test text, or a clear failure. The worker is injected (any
 * {@link TirionDispatchWorker}, including fakes) so this stays testable without
 * spawning anything.
 */
export async function generateArtifactWithTirion(
  task: TestTaskDefinition,
  worker: TirionDispatchWorker,
): Promise<TirionGenerationOutcome> {
  const prompt = buildTestGenerationPrompt(task);
  let result: TirionWorkerResult;
  try {
    result = await worker.dispatch(prompt);
  } catch (error) {
    // The worker contract says dispatch never throws; be defensive anyway.
    return {
      ok: false,
      reason: "tirion worker threw unexpectedly",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  if (result.status !== "succeeded") {
    return {
      ok: false,
      reason: `tirion worker finished with status=${result.status} (exit=${String(result.exitCode)})`,
      detail: result.detail,
      status: result.status,
      sessionId: result.sessionId,
    };
  }
  const content = result.stdout.trim();
  if (content.length === 0) {
    return {
      ok: false,
      reason: "tirion exited successfully but produced no output",
      detail: result.detail,
      status: result.status,
      sessionId: result.sessionId,
    };
  }
  return {
    ok: true,
    content,
    sessionId: result.sessionId,
    status: result.status,
    detail: result.detail,
  };
}
