import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { UsageError } from "@orb/tooling/floor/cli/run-tool";
import { planMutationRun } from "@orb/tooling/mutation-run";

function plantSource(root: string): void {
  mkdirSync(join(root, "packages", "kit", "src", "dice"), { recursive: true });
  mkdirSync(join(root, "packages", "kit", "src", "lonely"), { recursive: true });
  mkdirSync(join(root, "tests", "kit", "dice"), { recursive: true });
  mkdirSync(join(root, "tooling"));
  for (const name of ["dice/index.ts", "dice/index.test.ts", "dice/types.d.ts", "dice/notes.md", "lonely/index.ts"]) {
    writeFileSync(join(root, "packages", "kit", "src", name), "");
  }
  writeFileSync(join(root, "tooling", "index.ts"), "");
}

const DICE = "packages/kit/src/dice/index.ts";
const DICE_TESTS = "tests/kit/dice/**/*.test.ts";

test("an exact source file runs against its mirror directory", ({ scratch }) => {
  plantSource(scratch);
  expect(planMutationRun([DICE, join(scratch, DICE)], scratch)).toEqual({ files: [DICE, DICE], tests: [DICE_TESTS], workerThread: false });
});

test("--tests replaces the mirror, which a file with no mirror needs", ({ scratch }) => {
  plantSource(scratch);
  const lonely = "packages/kit/src/lonely/index.ts";
  expect(() => planMutationRun([lonely], scratch)).toThrow(/no test directory mirrors/u);
  expect(planMutationRun([lonely, "--tests", "tests/kit/dice/a.test.ts"], scratch).tests).toEqual(["tests/kit/dice/a.test.ts"]);
});

test.for([
  ["packages/kit/src/**/*.ts", /pattern/u],
  [`${DICE},other.ts`, /pattern/u],
  ["packages/kit/src/dice", /not a file/u],
  ["packages/kit/src/absent.ts", /not a file/u],
  ["packages/kit/src/dice/notes.md", /not TypeScript/u],
  ["packages/kit/src/dice/types.d.ts", /not TypeScript/u],
  ["packages/kit/src/dice/index.test.ts", /is a test/u],
  ["../outside.ts", /outside/u],
  ["tooling/index.ts", /not package source/u],
] as const)("%s is refused, so a broad run cannot be spelled", ([path, reason], { scratch }) => {
  plantSource(scratch);
  expect(() => planMutationRun([DICE, path], scratch)).toThrow(reason);
});

test.for([
  ["tests/kit/dice/**/*.ct.tsx", "playwright-ct"],
  ["tests/e2e/dice.spec.ts", "playwright-e2e"],
  ["tests/kit/dice/shape.test-d.ts", "vitest-typecheck"],
] as const)("--tests %s is refused, because only Vitest runs inside the sandbox", ([spec, runtime], { scratch }) => {
  plantSource(scratch);
  // The accepted Vitest entries beside it are the control: the same call passes without the spec.
  const vitestTests = ["tests/kit/dice/a.test.ts", "tests/kit/dice/b.int.test.ts"];
  expect(planMutationRun([DICE, "--tests", ...vitestTests], scratch).tests).toEqual(vitestTests);
  expect(() => planMutationRun([DICE, "--tests", ...vitestTests, spec], scratch)).toThrow(new RegExp(`${runtime}.*Vitest suites only`, "u"));
});

test("no files, or a bare --tests, is misuse and never Stryker's default of every source file", ({ scratch }) => {
  plantSource(scratch);
  expect(() => planMutationRun([], scratch)).toThrow(UsageError);
  expect(() => planMutationRun(["--tests", DICE_TESTS], scratch)).toThrow(UsageError);
  expect(() => planMutationRun([DICE, "--tests"], scratch)).toThrow(UsageError);
});

test("a line range limits the mutants to those lines, and one number is one line", ({ scratch }) => {
  plantSource(scratch);
  expect(planMutationRun([`${DICE}:12-20`, `${DICE}:30`], scratch)).toEqual({
    files: [DICE, DICE],
    tests: [DICE_TESTS],
    workerThread: false,
    mutate: [`${DICE}:12-20`, `${DICE}:30-30`],
  });
  // The control: the same file with no range carries no `mutate`, so Stryker mutates the whole file.
  expect(planMutationRun([DICE], scratch)).not.toHaveProperty("mutate");
});

test("--with adds suites to the mirror, --tests replaces it, and a file with no mirror runs on --with alone", ({ scratch }) => {
  plantSource(scratch);
  const lonely = "packages/kit/src/lonely/index.ts";
  expect(planMutationRun([DICE, "--with", "tests/kit/other/a.test.ts"], scratch).tests).toEqual([DICE_TESTS, "tests/kit/other/a.test.ts"]);
  expect(planMutationRun([DICE, "--tests", "tests/kit/other/a.test.ts"], scratch).tests).toEqual(["tests/kit/other/a.test.ts"]);
  expect(planMutationRun([lonely, "--with", "tests/kit/other/a.test.ts"], scratch).tests).toEqual(["tests/kit/other/a.test.ts"]);
  expect(() => planMutationRun([lonely], scratch)).toThrow(/no test directory mirrors/u);
});

test("both test flags at once, or a bare --with, is misuse", ({ scratch }) => {
  plantSource(scratch);
  expect(() => planMutationRun([DICE, "--with", "a.test.ts", "--tests", "b.test.ts"], scratch)).toThrow(UsageError);
  expect(() => planMutationRun([DICE, "--with"], scratch)).toThrow(UsageError);
});

const MODEL_CACHE = "packages/inference/src/backends/local-light/model-cache.ts";
const COMPILE_WORKER = "packages/server/src/primitives/regex/compile-worker.ts";
const KERNEL_TEST = "tests/inference/backends/local-light/model-cache-kernel.int.test.ts";

function plantWorkers(root: string): void {
  for (const file of [MODEL_CACHE, COMPILE_WORKER]) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    writeFileSync(join(root, file), "");
  }
}

test("a file that runs in a worker thread asks for a run without per-test coverage, and one the worker never sees a mutant in is refused by name", ({
  scratch,
}) => {
  plantSource(scratch);
  plantWorkers(scratch);
  expect(planMutationRun([MODEL_CACHE, "--tests", KERNEL_TEST], scratch)).toEqual({ files: [MODEL_CACHE], tests: [KERNEL_TEST], workerThread: true });
  // One worker file among others asks for it too, and a run of main-thread files alone does not.
  expect(planMutationRun([DICE, MODEL_CACHE, "--tests", KERNEL_TEST], scratch).workerThread).toBe(true);
  expect(planMutationRun([DICE], scratch).workerThread).toBe(false);
  // The refusal is a usage error that names the file. Its reason is the table's own words, which this case does not restate.
  expect(() => planMutationRun([COMPILE_WORKER, "--tests", KERNEL_TEST], scratch)).toThrow(UsageError);
  expect(() => planMutationRun([COMPILE_WORKER, "--tests", KERNEL_TEST], scratch)).toThrow(COMPILE_WORKER);
});

// A worker a package adds later would read as uncovered until it is named: the guard walks every worker the packages start.
test("every worker thread a server or inference module starts is either measured or refused by name", ({ repoRoot }) => {
  const entries = globSync("packages/{server,inference}/src/**/*.ts", { cwd: repoRoot }).flatMap((file) =>
    [...readFileSync(join(repoRoot, file), "utf8").matchAll(/new Worker\(\s*new URL\("([^"]+)", import\.meta\.url\)/gu)].map((match) =>
      join(dirname(file), match[1] ?? ""),
    ),
  );
  // The control: the walk finds the worker entries the tables name, so an empty answer is a broken walk.
  expect(entries).toContain(join(dirname(MODEL_CACHE), "model-worker.ts"));
  const unnamed = nonEmpty(entries).filter((entry) => {
    try {
      return !planMutationRun([entry, "--tests", KERNEL_TEST], repoRoot).workerThread;
    } catch (error) {
      // Every entry here is an existing package source file, so a usage error that names it is the worker refusal.
      return !(error instanceof UsageError && error.message.includes(entry));
    }
  });
  expect(unnamed).toEqual([]);
});
