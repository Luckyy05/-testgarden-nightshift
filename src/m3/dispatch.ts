import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { TASK_CATALOG, validateCatalog } from "./catalog.js";
import type { TestTaskDefinition } from "./types.js";

/**
 * The seam through which Omega's workflow obtains test-generation tasks and
 * their artifacts — i.e. where a task source is dispatched to and results are
 * received from (requirement 3).
 *
 * SUPPORTED implementation: {@link ArtifactTestTaskSource} (tasks + pytest
 * artifacts read from disk).
 *
 * BLOCKED (deliberately NOT implemented): a live Tirion task source. Omega's
 * documented mechanism for reaching a remote agent is A2A —
 * `remoteA2aAgent` / `A2AHttpClient` in `@future-agi/omega-core` — which
 * requires a Tirion A2A agent card/URL plus auth credentials
 * (`RemoteA2aAgentOptions.clientOptions` / `requestOptions`). No such endpoint
 * or credentials exist in this environment and none may be invented, so live
 * Tirion dispatch is reported as a blocked external prerequisite. This
 * interface is exactly where such an adapter would plug in; it is intentionally
 * not stubbed here so that nothing misleading can be presented as a real
 * integration.
 */
export interface TestTaskSource {
  /** Discriminator for logging/evidence ("artifact", or a future "tirion-a2a"). */
  readonly kind: string;
  /** The structured test-generation tasks to dispatch. */
  listTasks(): readonly TestTaskDefinition[];
  /** The generated pytest source for one task. */
  loadArtifact(task: TestTaskDefinition): Promise<string>;
}

/** A task whose artifact was read, with duplicate/missing annotations. */
export interface PreparedTask {
  readonly task: TestTaskDefinition;
  /** Artifact content; undefined when the artifact is missing. */
  readonly content?: string;
  /** Set when this task's artifact duplicates an earlier task's content. */
  readonly duplicateOf?: string;
  /** True when the artifact file could not be read. */
  readonly missing?: boolean;
}

export interface PrepareResult {
  readonly prepared: readonly PreparedTask[];
  /** Catalog structure problems (empty when the catalog is well-formed). */
  readonly problems: readonly string[];
}

/**
 * A task source backed by an on-disk catalog and generated-test artifacts.
 * This is the supported, independently testable dispatch path for M3.
 */
export class ArtifactTestTaskSource implements TestTaskSource {
  readonly kind = "artifact";

  constructor(
    private readonly catalog: readonly TestTaskDefinition[],
    private readonly artifactsDir: string,
  ) {}

  listTasks(): readonly TestTaskDefinition[] {
    return this.catalog;
  }

  async loadArtifact(task: TestTaskDefinition): Promise<string> {
    return readFile(join(this.artifactsDir, task.artifact), "utf8");
  }
}

/** Build the default artifact-backed source over the shipped catalog. */
export function createDefaultTaskSource(artifactsDir: string): ArtifactTestTaskSource {
  return new ArtifactTestTaskSource(TASK_CATALOG, artifactsDir);
}

/** Truncated SHA-256 of an artifact's content, for duplicate detection. */
export function artifactDigest(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex").slice(0, 16);
}

/**
 * Validate the catalog, load every artifact, and annotate duplicates and
 * missing files. The first task whose content digest is seen owns it; later
 * tasks with the same digest are marked `duplicateOf`.
 */
export async function prepareTasks(source: TestTaskSource): Promise<PrepareResult> {
  const problems = validateCatalog(source.listTasks());
  const tasks = source.listTasks();

  const contents = new Map<string, string>();
  const missing = new Set<string>();
  for (const task of tasks) {
    try {
      contents.set(task.id, await source.loadArtifact(task));
    } catch {
      missing.add(task.id);
    }
  }

  const ownerByDigest = new Map<string, string>();
  const prepared: PreparedTask[] = [];
  for (const task of tasks) {
    if (missing.has(task.id)) {
      prepared.push({ task, missing: true });
      continue;
    }
    const content = contents.get(task.id) as string;
    const digest = artifactDigest(content);
    const owner = ownerByDigest.get(digest);
    if (owner === undefined) {
      ownerByDigest.set(digest, task.id);
      prepared.push({ task, content });
    } else {
      prepared.push({ task, content, duplicateOf: owner });
    }
  }
  return { prepared, problems };
}