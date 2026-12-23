import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  ArtifactTestTaskSource,
  artifactDigest,
  createDefaultTaskSource,
  prepareTasks,
} from "../src/m3/dispatch.js";
import type { TestTaskSource } from "../src/m3/dispatch.js";
import type { TestTaskDefinition } from "../src/m3/types.js";

const artifactsDir = fileURLToPath(new URL("../../target/generated_tests", import.meta.url));

function task(id: string, artifact = `${id}.py`): TestTaskDefinition {
  return {
    id,
    title: `task ${id}`,
    description: `description ${id}`,
    priority: "medium",
    acceptanceCriteria: ["criterion"],
    targetModule: "semverlite",
    artifact,
  };
}

/** A minimal in-memory task source for duplicate/missing tests. */
class FakeSource implements TestTaskSource {
  readonly kind = "fake";
  constructor(
    private readonly tasks: readonly TestTaskDefinition[],
    private readonly contents: ReadonlyMap<string, string>,
  ) {}
  listTasks(): readonly TestTaskDefinition[] {
    return this.tasks;
  }
  async loadArtifact(t: TestTaskDefinition): Promise<string> {
    const content = this.contents.get(t.id);
    if (content === undefined) throw new Error(`missing artifact for ${t.id}`);
    return content;
  }
}

test("the default artifact source lists the catalog and loads real artifacts", async () => {
  const source = createDefaultTaskSource(artifactsDir);
  const tasks = source.listTasks();
  assert.ok(tasks.length > 0);
  const content = await source.loadArtifact(tasks[0]);
  assert.ok(content.includes("def test_"), "artifact should contain pytest tests");
});

test("prepareTasks over the real catalog: no problems, duplicates, or missing", async () => {
  const source = createDefaultTaskSource(artifactsDir);
  const { prepared, problems } = await prepareTasks(source);
  assert.deepEqual(problems, []);
  assert.equal(prepared.length, source.listTasks().length);
  for (const entry of prepared) {
    assert.equal(entry.missing, undefined, `${entry.task.id} should not be missing`);
    assert.equal(entry.duplicateOf, undefined, `${entry.task.id} should not be a duplicate`);
    assert.ok(entry.content !== undefined);
  }
});

test("artifactDigest is stable and content-sensitive", () => {
  assert.equal(artifactDigest("abc"), artifactDigest("abc"));
  assert.notEqual(artifactDigest("abc"), artifactDigest("abd"));
  assert.equal(artifactDigest("abc").length, 16);
});

test("prepareTasks flags identical content as a duplicate of the first owner", async () => {
  const same = "def test_same():\n    assert True\n";
  const source = new FakeSource([task("tg-0001"), task("tg-0002")], new Map([
    ["tg-0001", same],
    ["tg-0002", same],
  ]));
  const { prepared } = await prepareTasks(source);
  assert.equal(prepared[0].duplicateOf, undefined);
  assert.equal(prepared[0].missing, undefined);
  assert.equal(prepared[1].duplicateOf, "tg-0001");
});

test("prepareTasks flags an unreadable artifact as missing", async () => {
  const source = new FakeSource([task("tg-0001")], new Map());
  const { prepared } = await prepareTasks(source);
  assert.equal(prepared[0].missing, true);
  assert.equal(prepared[0].content, undefined);
});

test("ArtifactTestTaskSource exposes its kind for evidence", () => {
  const source = new ArtifactTestTaskSource([task("tg-0001")], artifactsDir);
  assert.equal(source.kind, "artifact");
});