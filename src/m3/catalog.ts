import type { TaskPriority, TestTaskDefinition } from "./types.js";

/**
 * The M3 test-generation task catalog. Each task targets a cluster of real
 * SemVerLite behaviors that the M2 pytest suite deliberately left untested
 * (see `target/README.md`); each task's `artifact` is the generated pytest file
 * that closes that gap. IDs, descriptions, priorities, and acceptance criteria
 * make the tasks structured and trackable (requirement 2).
 */
export const TASK_CATALOG: readonly TestTaskDefinition[] = [
  {
    id: "tg-0001",
    title: "parse() rejects malformed version strings",
    description:
      "Exercise the strict error path of semverlite.version.parse: leading zeros, missing/extra components, whitespace, non-string input, and malformed prerelease/build sections.",
    priority: "high",
    acceptanceCriteria: [
      "Every invalid input raises InvalidVersionError",
      "A valid parse still succeeds",
    ],
    targetModule: "semverlite.version",
    artifact: "test_tg_0001_invalid_versions.py",
  },
  {
    id: "tg-0002",
    title: "parse_prerelease() splits and validates identifiers",
    description:
      "Numeric prerelease identifiers (no leading zeros) become int, alphanumeric stay str; empty/malformed input is rejected.",
    priority: "medium",
    acceptanceCriteria: [
      "Mixed identifiers parse to the correct int/str tuple",
      "Empty and malformed prerelease strings raise InvalidVersionError",
    ],
    targetModule: "semverlite.version",
    artifact: "test_tg_0002_parse_prerelease.py",
  },
  {
    id: "tg-0003",
    title: "Prerelease precedence follows semver 2.0.0",
    description:
      "Release outranks prerelease; numeric identifiers rank below alphanumeric; shorter lists rank below longer when prefixes are equal; lexicographic/numeric comparison per identifier.",
    priority: "high",
    acceptanceCriteria: [
      "The full prerelease precedence chain orders correctly",
      "Release-vs-prerelease and numeric-vs-alphanumeric rules hold",
    ],
    targetModule: "semverlite.version",
    artifact: "test_tg_0003_prerelease_precedence.py",
  },
  {
    id: "tg-0004",
    title: "Version ordering operators and sorted()",
    description:
      "<, <=, >, >= reflect semver precedence and sorted() orders versions by precedence (build metadata ignored).",
    priority: "medium",
    acceptanceCriteria: [
      "Comparison operators agree with compare()",
      "sorted() produces precedence order",
    ],
    targetModule: "semverlite.version",
    artifact: "test_tg_0004_ordering_dunders.py",
  },
  {
    id: "tg-0005",
    title: "Equality and hashing ignore build metadata",
    description:
      "Versions differing only in build metadata are equal and hash alike; == against a non-Version is False; repr is stable.",
    priority: "medium",
    acceptanceCriteria: [
      "Build-only differences do not affect equality or hash",
      "Comparison with foreign types is False, not an error",
    ],
    targetModule: "semverlite.version",
    artifact: "test_tg_0005_equality_hash_build.py",
  },
  {
    id: "tg-0006",
    title: "latest() selects the highest-precedence version",
    description:
      "latest() returns the maximum, accepts strings and Version objects, raises ValueError on empty input, and resolves build-only ties to the first maximum.",
    priority: "high",
    acceptanceCriteria: [
      "Returns the highest-precedence version",
      "Empty input raises ValueError; ties resolve deterministically",
    ],
    targetModule: "semverlite.version",
    artifact: "test_tg_0006_latest.py",
  },
  {
    id: "tg-0007",
    title: "Direct Version construction validates fields",
    description:
      "Negative/non-integer components, bool components, invalid build metadata, and invalid prerelease identifiers raise InvalidVersionError; well-formed construction is stored as given.",
    priority: "medium",
    acceptanceCriteria: [
      "Invalid field values raise InvalidVersionError",
      "Valid construction stores fields unchanged",
    ],
    targetModule: "semverlite.version",
    artifact: "test_tg_0007_version_construction.py",
  },
  {
    id: "tg-0008",
    title: "Constraint() rejects malformed constraint text",
    description:
      "Empty/whitespace constraints, empty alternatives, build metadata, dangling operators, non-numeric components, and partial-with-prerelease all raise InvalidConstraintError.",
    priority: "high",
    acceptanceCriteria: [
      "Each invalid constraint raises InvalidConstraintError",
      "A valid constraint does not raise",
    ],
    targetModule: "semverlite.constraints",
    artifact: "test_tg_0008_invalid_constraints.py",
  },
  {
    id: "tg-0009",
    title: "Partial versions pad; caret/tilde handle 0.x per spec",
    description:
      "Partial versions are zero-padded; caret raises the leftmost non-zero component (^0.2.3 <0.3.0, ^0.0.3 <0.0.4); tilde bumps the lowest specified component (~1 <2.0.0).",
    priority: "high",
    acceptanceCriteria: [
      "Partial versions behave as their zero-padded equivalents",
      "0.x caret/tilde upper bounds match the documented spec",
    ],
    targetModule: "semverlite.constraints",
    artifact: "test_tg_0009_partial_and_zero_x.py",
  },
  {
    id: "tg-0010",
    title: "Ordering operators and combined comparators",
    description:
      ">, <, >=, <= compare by precedence; multiple comparators are ANDed; an operator may stand alone before its version (>= 1.0.0).",
    priority: "medium",
    acceptanceCriteria: [
      "Each ordering operator matches precedence at boundaries",
      "Combined comparators AND; standalone operators parse",
    ],
    targetModule: "semverlite.constraints",
    artifact: "test_tg_0010_comparison_operators.py",
  },
  {
    id: "tg-0011",
    title: "The '*' wildcard matches every version",
    description:
      "'*' satisfies any version (including prereleases), alone and inside an alternative.",
    priority: "low",
    acceptanceCriteria: [
      "'*' matches any version",
      "'*' works within a '||' alternative",
    ],
    targetModule: "semverlite.constraints",
    artifact: "test_tg_0011_wildcard.py",
  },
  {
    id: "tg-0012",
    title: "Prerelease constraints and the public API surface",
    description:
      "Constraints accept prereleases and compare by precedence; parse_constraint returns a Constraint; Constraint.satisfies accepts a Version; Comparator is usable directly; str/repr round-trip.",
    priority: "low",
    acceptanceCriteria: [
      "Prerelease constraints compare by precedence",
      "parse_constraint/Comparator/Constraint.satisfies behave as documented",
    ],
    targetModule: "semverlite.constraints",
    artifact: "test_tg_0012_prerelease_constraints.py",
  },
];

const PRIORITIES: readonly string[] = ["high", "medium", "low"];
const ID_RE = /^[a-z]+-[0-9]{4}$/;

/**
 * Validate a catalog's structure. Returns a list of human-readable problems;
 * an empty list means the catalog is well-formed (unique IDs, required fields,
 * valid priorities, non-empty acceptance criteria, artifact names present).
 */
export function validateCatalog(catalog: readonly TestTaskDefinition[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const task of catalog) {
    if (!ID_RE.test(task.id)) problems.push(`invalid id: ${JSON.stringify(task.id)}`);
    if (seen.has(task.id)) problems.push(`duplicate id: ${task.id}`);
    seen.add(task.id);
    if (!task.title) problems.push(`${task.id}: missing title`);
    if (!task.description) problems.push(`${task.id}: missing description`);
    if (!PRIORITIES.includes(task.priority)) {
      problems.push(`${task.id}: invalid priority ${JSON.stringify(task.priority)}`);
    }
    if (!task.targetModule) problems.push(`${task.id}: missing targetModule`);
    if (!task.artifact) problems.push(`${task.id}: missing artifact`);
    if (!Array.isArray(task.acceptanceCriteria) || task.acceptanceCriteria.length === 0) {
      problems.push(`${task.id}: missing acceptance criteria`);
    }
  }
  return problems;
}

/** Look up one task by id, or undefined. */
export function findTask(
  catalog: readonly TestTaskDefinition[],
  id: string,
): TestTaskDefinition | undefined {
  return catalog.find((task) => task.id === id);
}

/** Convenience: the default catalog cast to a concrete priority type. */
export function defaultCatalog(): readonly TestTaskDefinition[] {
  return TASK_CATALOG;
}

export type { TaskPriority };