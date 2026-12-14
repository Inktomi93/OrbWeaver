// `pnpm unwired coverage` end to end over a planted package that a real Node process runs with V8 coverage on: the
// entries no run executed are listed with their heuristic kind, the ones it executed are not, and `--files` narrows
// both the list and the Node suite's own scope.
import { readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { runFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import { z } from "zod";
import { COVERAGE_DIR_ENV, COVERAGE_LAYOUT } from "../../../tooling/src/floor/testing/coverage-collection.ts";
import { runCoverage } from "../../../tooling/src/unwired/coverage/coverage.ts";
import { UNEXECUTED_KINDS } from "../../../tooling/src/unwired/coverage/kinds.ts";

const SOURCE = "packages/demo/src/kinds.ts";
const OTHER = "packages/other/src/spare.ts";
const TEXT = [
  "export interface Prefs {",
  "  readonly compact: boolean;",
  "}",
  "export function size(prefs: Prefs, width: number | undefined): number {",
  "  if (prefs.compact) {",
  "    return 1;",
  "  }",
  "  const w = width ?? 640;",
  "  if (w < 0) {",
  '    throw new RangeError("negative width");',
  "  }",
  "  let out = w;",
  "  if (w > 2000) {",
  "    out = 2000;",
  "  }",
  "  return out;",
  "}",
  "export function onResize(): number {",
  "  return 0;",
  "}",
  "export function watch(target: EventTarget): void {",
  '  target.addEventListener("resize", () => {',
  "    size({ compact: false }, 1);",
  "  });",
  "}",
  "export function spare(): number {",
  "  return 3;",
  "}",
  "",
].join("\n");
// The product's own entry, so the process loads no first-party module outside packages/*/src and is no harness.
const MAIN = 'import { size, watch } from "./kinds.ts";\nsize({ compact: false }, 10);\nwatch(new EventTarget());\n';

const lineOf = (snippet: string): number => TEXT.slice(0, TEXT.indexOf(snippet)).split("\n").length;

const kindSchema = z.enum(UNEXECUTED_KINDS);
const reportSchema = z.object({
  scope: z.array(z.string()).nullable(),
  kinds: z.object({ counts: z.object({ functions: z.record(kindSchema, z.number()), branchArms: z.record(kindSchema, z.number()) }) }),
  unseenFiles: z.array(z.string()),
  files: z.array(
    z.object({
      file: z.string(),
      functions: z.array(z.object({ name: z.string(), line: z.number(), kind: kindSchema })),
      branches: z.array(z.object({ type: z.string(), line: z.number(), arm: z.number(), kind: kindSchema })),
    }),
  ),
});

// A planted repository whose e2e suite is one real Node process writing `NODE_V8_COVERAGE` dumps where the command
// reads a suite's server coverage, and whose Node suite is a stand-in that records the argv it was handed.
async function plantRepo(plantedTree: (files: Record<string, string>) => Promise<string>): Promise<string> {
  const root = await plantedTree({
    "package.json": JSON.stringify({
      name: "planted",
      private: true,
      scripts: {
        e2e: `NODE_V8_COVERAGE="$${COVERAGE_DIR_ENV}/${COVERAGE_LAYOUT.node}" node packages/demo/src/main.ts`,
        "test:coverage": "node record-argv.mjs",
      },
    }),
    "record-argv.mjs": 'import { writeFileSync } from "node:fs";\nwriteFileSync("argv.json", JSON.stringify(process.argv.slice(2)));\n',
    [SOURCE]: TEXT,
    "packages/demo/src/main.ts": MAIN,
    [OTHER]: "export const spare = (): number => 1;\n",
  });
  expect(runFixtureGit(root, ["init", "--quiet"]).status).toBe(0);
  expect(runFixtureGit(root, ["add", "--all"]).status).toBe(0);
  return root;
}

const readReport = (root: string): z.infer<typeof reportSchema> => reportSchema.parse(JSON.parse(readFileSync(join(root, "report.json"), "utf8")));
const log = (): void => undefined;

test("an unexecuted function or branch arm is listed with its kind and an executed one is not", { timeout: 60_000 }, async ({ plantedTree }) => {
  const root = await plantRepo(plantedTree);
  expect(await runCoverage([`--root=${root}`, "--suites=e2e", "--out=report.json"], log)).toBe(0);
  const report = readReport(root);
  const [file] = report.files.filter((entry) => entry.file === SOURCE);
  // `size` and `watch` ran, as did each condition's other arm and the left side of `??`: none of them is listed.
  expect(file?.functions.map(({ line, kind }) => [line, kind])).toEqual([
    [lineOf("export function onResize"), "handler"],
    [lineOf("target.addEventListener"), "handler"],
    [lineOf("export function spare"), "other"],
  ]);
  expect(file?.branches.map(({ type, line, arm, kind }) => [type, line, arm, kind])).toEqual([
    ["if", lineOf("if (prefs.compact)"), 0, "setting"],
    ["binary-expr", lineOf("width ?? 640"), 1, "fallback"],
    ["if", lineOf("if (w < 0)"), 0, "fallback"],
    ["if", lineOf("if (w > 2000)"), 0, "other"],
  ]);
  expect(report.kinds.counts).toEqual({
    functions: { setting: 0, fallback: 0, handler: 2, other: 1 },
    branchArms: { setting: 1, fallback: 2, handler: 0, other: 1 },
  });
  // Control: the run's process never loaded the other package, so the whole-tree run names it unseen.
  expect(report.scope).toBeNull();
  expect(report.unseenFiles).toEqual([OTHER]);
});

test("--files lists only files under its prefix and hands the Node suite globs that cover them", { timeout: 60_000 }, async ({ plantedTree }) => {
  const root = await plantRepo(plantedTree);
  expect(await runCoverage([`--root=${root}`, "--suites=e2e", "--files=packages/other/", "--out=report.json"], log)).toBe(0);
  const narrowed = readReport(root);
  expect(narrowed.scope).toEqual(["packages/other/"]);
  expect(narrowed.files).toEqual([]);
  expect(narrowed.unseenFiles).toEqual([OTHER]);

  // The Node suite stand-in writes no map, so the run is refused as incomplete after it records the argv it got.
  await expect(runCoverage([`--root=${root}`, "--suites=node", "--files=packages/demo/", "--out=node.json"], log)).rejects.toThrow("node is incomplete");
  const includes = z
    .array(z.string())
    .parse(JSON.parse(readFileSync(join(root, "argv.json"), "utf8")))
    .flatMap((arg) => (arg.startsWith("--coverage.include=") ? [arg.slice("--coverage.include=".length)] : []));
  const admitted = (rel: string): boolean => includes.some((glob) => matchesGlob(rel, glob));
  expect(nonEmpty([SOURCE, "packages/demo/src/main.ts", "packages/demo/src/deep/nested/file.tsx"]).filter((rel) => !admitted(rel))).toEqual([]);
  // Control: a file of another package is outside the globs, so the Node suite does not cover the whole tree.
  expect(admitted(OTHER)).toBe(false);

  await expect(runCoverage([`--root=${root}`, "--files=a/", "--files=b/"], log)).rejects.toThrow("--files=b/: unknown or repeated argument");
});

test("--files takes the graph verbs' comma list: each prefix is listed and handed to the Node suite", { timeout: 60_000 }, async ({ plantedTree }) => {
  const root = await plantRepo(plantedTree);
  expect(await runCoverage([`--root=${root}`, "--suites=e2e", "--files=packages/other/,packages/demo/src/", "--out=report.json"], log)).toBe(0);
  const report = readReport(root);
  expect(report.scope).toEqual(["packages/other/", "packages/demo/src/"]);
  expect(report.files.map(({ file }) => file)).toContain(SOURCE);
  expect(report.unseenFiles).toEqual([OTHER]);

  await expect(runCoverage([`--root=${root}`, "--suites=node", "--files=packages/other/,packages/demo/", "--out=node.json"], log)).rejects.toThrow(
    "node is incomplete",
  );
  const includes = z
    .array(z.string())
    .parse(JSON.parse(readFileSync(join(root, "argv.json"), "utf8")))
    .flatMap((arg) => (arg.startsWith("--coverage.include=") ? [arg.slice("--coverage.include=".length)] : []));
  expect(nonEmpty([SOURCE, OTHER]).filter((rel) => !includes.some((glob) => matchesGlob(rel, glob)))).toEqual([]);
  // Control: a file under neither prefix stays outside the globs.
  expect(nonEmpty(includes).some((glob) => matchesGlob("packages/third/src/x.ts", glob))).toBe(false);

  await expect(runCoverage([`--root=${root}`, "--files=a/,"], log)).rejects.toThrow("every comma-separated prefix needs text");
});
