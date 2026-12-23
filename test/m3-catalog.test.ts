import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TASK_CATALOG, validateCatalog } from "../src/m3/catalog.js";

const generatedTestsDir = fileURLToPath(new URL("../../target/generated_tests", import.meta.url));

test("the shipped catalog is structurally valid", () => {
  assert.deepEqual(validateCatalog(TASK_CATALOG), []);
});

test("catalog ids are unique and well-formed", () => {
  const ids = TASK_CATALOG.map((task) => task.id);
  assert.equal(new Set(ids).size, ids.length, "ids must be unique");
  for (const id of ids) assert.match(id, /^[a-z]+-[0-9]{4}$/, `bad id: ${id}`);
});

test("every task has required fields and an existing artifact file", () => {
  assert.ok(TASK_CATALOG.length > 0);
  for (const task of TASK_CATALOG) {
    assert.ok(task.title, `${task.id}: title`);
    assert.ok(task.description, `${task.id}: description`);
    assert.ok(["high", "medium", "low"].includes(task.priority), `${task.id}: priority`);
    assert.ok(task.targetModule, `${task.id}: targetModule`);
    assert.ok(task.acceptanceCriteria.length > 0, `${task.id}: acceptance criteria`);
    assert.ok(
      existsSync(join(generatedTestsDir, task.artifact)),
      `${task.id}: artifact ${task.artifact} must exist`,
    );
  }
});

test("validateCatalog detects a duplicate id", () => {
  const duplicate = [TASK_CATALOG[0], TASK_CATALOG[0]];
  const problems = validateCatalog(duplicate);
  assert.ok(problems.some((problem) => problem.includes("duplicate id")));
});