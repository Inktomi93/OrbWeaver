// The whole-tree ESLint parts in `scripts/eslint-parts.ts` are the parts CI lints, every whole-tree lint command runs
// them, and together they lint every file a whole-tree run lints, each once. The file sets come from the runner's own
// enumeration, with every rule filtered out and a parser that reads nothing, so no typed program loads.
// @subject scripts/eslint-parts.ts
import { join, relative } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { TEST_WORLDS } from "@orb/tooling/floor/testing/test-world-names";
import { worldSpecs } from "@orb/tooling/floor/testing/test-worlds";
import { ESLint } from "eslint";
import ts from "typescript";
import { parse } from "yaml";
import { z } from "zod";
import {
  chunked,
  ESLINT_CONFIG_FLAG,
  ESLINT_LINT_SCRIPT,
  ESLINT_PART_FILES_PER_PROCESS,
  ESLINT_PARTS,
  ESLINT_PARTS_SCRIPT,
  enumeratedFiles,
} from "../../scripts/eslint-parts.ts";
import { read, workflowJobs } from "./_workflow-support.ts";

const RUNNER = "scripts/eslint-parts.ts";
const PARTS_COMMAND = `pnpm ${ESLINT_PARTS_SCRIPT}`;

// Every line of every run step in a workflow, trimmed, so a multi-line step's commands compare one by one.
function runLines(repoRoot: string, workflow: string): string[] {
  return Object.values(workflowJobs(repoRoot, workflow)).flatMap(({ steps }) => steps.flatMap(({ run }) => (run ?? "").split("\n").map((line) => line.trim())));
}

const lefthookConfig = z.object({ "pre-push": z.object({ commands: z.record(z.string(), z.object({ run: z.string() })) }) });

test("the CI eslint matrix runs exactly the parts the pre-push runner runs, through that runner", ({ repoRoot }) => {
  const parts = workflowJobs(repoRoot, "ci")["eslint"]?.strategy?.matrix;
  const matrix = typeof parts === "object" ? parts.part : undefined;
  expect(matrix).toEqual(ESLINT_PARTS.map((part) => part.name));
  const steps = workflowJobs(repoRoot, "ci")["eslint"]?.steps.map(({ run }) => run) ?? [];
  expect(steps).toContain(`${PARTS_COMMAND} \${{ matrix.part }}`);
});

test("pre-push and the contributor workflow lint the whole tree through the parts runner", ({ repoRoot }) => {
  const manifest = z.object({ scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(read(repoRoot, "package.json")));
  expect(manifest.scripts[ESLINT_PARTS_SCRIPT]).toBe(`node ${RUNNER}`);
  const prePush = lefthookConfig.parse(parse(read(repoRoot, "lefthook.yml")))["pre-push"].commands;
  expect(prePush["eslint"]?.run).toBe(PARTS_COMMAND);
  const contributor = runLines(repoRoot, "contributor");
  expect(contributor).toContain(PARTS_COMMAND);
  // A bare `pnpm lint:eslint` line there is a whole-tree run in one process, the form that exhausts its heap.
  expect(nonEmpty(contributor).filter((line) => line === `pnpm ${ESLINT_LINT_SCRIPT}` || line.startsWith(`pnpm ${ESLINT_LINT_SCRIPT} `))).toEqual([]);
});

test("the parts lint every file a whole-tree run lints, and no file twice", { timeout: 300_000 }, async ({ repoRoot }) => {
  const whole = await enumeratedFiles(repoRoot, { targets: ["."], ignorePatterns: [] });
  const byPart = await Promise.all(ESLINT_PARTS.map((part) => enumeratedFiles(repoRoot, part)));
  const linted = byPart.flat();
  const twice = nonEmpty(linted).filter((file, index) => linted.indexOf(file) !== index);
  expect(whole.length).toBeGreaterThan(0);
  expect(twice).toEqual([]);
  expect(linted.toSorted()).toEqual(whole.toSorted());
});

test("a part lints in processes of at most the file bound, each file in exactly one", () => {
  const files = Array.from({ length: 2 * ESLINT_PART_FILES_PER_PROCESS + 1 }, (_, index) => `tests/file-${index}.ts`);
  const chunks = chunked(files, ESLINT_PART_FILES_PER_PROCESS);
  expect(chunks.map((chunk) => chunk.length)).toEqual([ESLINT_PART_FILES_PER_PROCESS, ESLINT_PART_FILES_PER_PROCESS, 1]);
  expect(chunks.flat()).toEqual(files);
  expect(chunked([], ESLINT_PART_FILES_PER_PROCESS)).toEqual([]);
});

// The root files each test world's tsconfig names, as tsc resolves its `include` and `exclude`.
function worldFiles(repoRoot: string, world: string): ReadonlySet<string> {
  const parsed = ts.getParsedCommandLineOfConfigFile(join(repoRoot, world), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined });
  return new Set((parsed?.fileNames ?? []).map((file) => relative(repoRoot, file).replaceAll("\\", "/")));
}

const parserProject = z.object({ languageOptions: z.object({ parserOptions: z.object({ project: z.array(z.string()).optional() }).optional() }).optional() });

test("a test-world file takes its own world's project, so no part builds two test-world programs", { timeout: 300_000 }, async ({ repoRoot }) => {
  const worlds = TEST_WORLDS.map((world) => ({ world, files: worldFiles(repoRoot, world) }));
  const eslint = new ESLint({ cwd: repoRoot, flags: [ESLINT_CONFIG_FLAG] });
  const projectOf = async (file: string): Promise<readonly string[]> =>
    parserProject.parse(await eslint.calculateConfigForFile(join(repoRoot, file))).languageOptions?.parserOptions?.project ?? [];
  const byPart = await Promise.all(ESLINT_PARTS.map(async (part) => ({ part, files: await enumeratedFiles(repoRoot, part) })));
  const wrong: string[] = [];
  const builds = new Map<string, Set<string>>();
  for (const { part, files } of byPart) {
    for (const file of files) {
      const project = await projectOf(file);
      const world = project.find((name) => worlds.some((entry) => entry.world === name));
      if (world === undefined) {
        continue;
      }
      // The first world whose tsconfig names the file owns it; a file no world names has no world project to take.
      const owner = worlds.find((entry) => entry.files.has(file))?.world ?? "no world";
      if (project.length !== 1 || world !== owner) {
        wrong.push(`${file}: ${project.join(", ")} (owner ${owner})`);
      }
      builds.set(part.name, (builds.get(part.name) ?? new Set()).add(world));
    }
  }
  expect(wrong).toEqual([]);
  expect([...builds].filter(([, built]) => built.size > 1).map(([name, built]) => `${name}: ${[...built].join(", ")}`)).toEqual([]);
  // Positive control: every test world is linted by some part.
  expect(new Set([...builds.values()].flatMap((built) => [...built]))).toEqual(new Set(TEST_WORLDS));
});

test("a world reads the include and exclude it inherits through extends, rebased on its own directory", async ({ plantedTree }) => {
  const shared = { include: ["suites/**/*", "ambient.d.ts"], exclude: ["suites/skipped"] };
  const root = await plantedTree({
    "base/tsconfig.shared.json": JSON.stringify(shared),
    "tsconfig.inherits.json": JSON.stringify({ extends: "./base/tsconfig.shared.json" }),
    "tsconfig.overrides.json": JSON.stringify({ extends: "./base/tsconfig.shared.json", include: ["own/**/*"] }),
  });
  expect(worldSpecs(root, "tsconfig.inherits.json")).toEqual({ include: ["base/suites/**/*", "base/ambient.d.ts"], exclude: ["base/suites/skipped"] });
  // Positive control: a world's own include outranks the inherited one, and the exclude it does not restate still arrives.
  expect(worldSpecs(root, "tsconfig.overrides.json")).toEqual({ include: ["own/**/*"], exclude: ["base/suites/skipped"] });
});
