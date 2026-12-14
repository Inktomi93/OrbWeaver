// The whole-tree ESLint run as parts. A part is a set of targets and ignore patterns; the runner lints its files in
// processes of at most ESLINT_PART_FILES_PER_PROCESS files, one process after another, and fails the part when its
// highest process peak passes the bar: the memory of the smallest runner the workflows use (D317). The bound is per
// process because the type checker keeps the types it instantiates for every file it types alive: the peak follows
// the files a process has linted, not only the tsconfig program it loaded, so the file list is the memory knob.
//
// Pre-push runs this file through `pnpm lint:eslint:parts`; the CI `eslint` matrix in `.github/workflows/ci.yml` runs
// it once per part, by name, and `tests/tooling/eslint-parts.repo.int.test.ts` fails when the matrix, the commands
// that run it and this table disagree, or when the parts stop covering the whole tree exactly once. A process whose
// peak passes the memory bar fails the run with its peak, because a heap raise is not an answer (D317): lower
// ESLINT_PART_FILES_PER_PROCESS or split the part instead. The peak each part prints is measured on that run; no
// recorded figure stands beside it to go stale.
// Each process runs ESLint directly, with the flags `pnpm lint:eslint` passes read from `package.json`, because pnpm
// replaces NODE_OPTIONS for a script it starts and so would drop the preload that reports the peak. The processes
// inherit this runner's NODE_OPTIONS, which `pnpm lint:eslint:parts` sets from `nodeOptions` in `pnpm-workspace.yaml`:
// the same heap a `pnpm lint:eslint` run gets.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { MS_PER_SECOND } from "@orb/kit/time";
import { TEST_WORLDS } from "@orb/tooling/floor/testing/test-world-names";
import { worldSpecs } from "@orb/tooling/floor/testing/test-worlds";
import type { Linter } from "eslint";
import { ESLint } from "eslint";
import { z } from "zod";
import { ESLINT_PEAK_DIR_PARAM } from "./eslint-peak-dir.ts";

/** One process's peak resident memory may not pass this: the 7 GiB of `macos-latest`, the smallest runner the workflows use. */
export const ESLINT_PART_PEAK_BAR_MIB = 7168;

/** The most files one process lints: the checker keeps the types of every file it has typed, so the file list sets the peak. */
export const ESLINT_PART_FILES_PER_PROCESS = 400;

/** The config flag `pnpm lint:eslint` passes; the enumeration and every process load the config through it. */
export const ESLINT_CONFIG_FLAG = "unstable_native_nodejs_ts_config";

const KIB_PER_MIB = 1024;

/** The package script whose flags every part lints with. */
export const ESLINT_LINT_SCRIPT = "lint:eslint";
/** The package script that runs this file; pre-push and the contributor workflow lint the whole tree through it. */
export const ESLINT_PARTS_SCRIPT = "lint:eslint:parts";
const ESLINT_BIN = "node_modules/eslint/bin/eslint.js";

/** One part of the whole-tree run: the targets and ignore patterns it lints. */
export interface EslintPart {
  readonly name: string;
  readonly targets: readonly string[];
  readonly ignorePatterns: readonly string[];
}

const ROOT = resolve(import.meta.dirname, "..");
const TESTS_DIR = "tests/";
const [NODE_WORLD, DOM_WORLD, ISO_WORLD] = TEST_WORLDS;

// The test files a later test world's tsconfig names for itself: its `include` specs under `tests/`, less a spec the
// node world includes too, because a file two worlds name takes the node world's project. The parts read the specs
// from the tsconfig, so a spec added to a world moves its files to that world's part with no edit here.
function ownTestSpecs(world: string): readonly string[] {
  const shared = new Set(worldSpecs(ROOT, NODE_WORLD).include);
  return worldSpecs(ROOT, world).include.filter((spec) => spec.startsWith(TESTS_DIR) && !shared.has(spec));
}

const DOM_TESTS = ownTestSpecs(DOM_WORLD);
// The component-test page the DOM world also names.
const DOM_PAGE = "playwright";
const ISO_TESTS = ownTestSpecs(ISO_WORLD);

// A package's own top-level files, its build and config scripts, take the node world's program `tsconfig.node.json`,
// which holds every node test; they lint in `root`, which builds that program for the root scripts anyway. An ignore
// pattern without a trailing slash also matches a directory, so this names the files by their extension's dot, and an
// unignore would reach the default-ignored `node_modules` too.
const PACKAGE_TOP_FILES = ["packages/*/*.*"];

// Each part loads only the typed programs its own files need, and memory follows the programs, not the file count.
// The client program is the largest, and one process holding every package program at once peaks near the bar, so
// packages split by package. Tests split by test world: each test file is linted with its own world's program alone.
export const ESLINT_PARTS = [
  { name: "client", targets: ["packages/client"], ignorePatterns: PACKAGE_TOP_FILES },
  { name: "server", targets: ["packages/server"], ignorePatterns: PACKAGE_TOP_FILES },
  { name: "ui", targets: ["packages/ui"], ignorePatterns: PACKAGE_TOP_FILES },
  { name: "packages", targets: ["packages"], ignorePatterns: ["packages/client/", "packages/server/", "packages/ui/", ...PACKAGE_TOP_FILES] },
  { name: "tests-node", targets: ["tests"], ignorePatterns: [...DOM_TESTS, ...ISO_TESTS] },
  { name: "tests-dom", targets: [...DOM_TESTS, DOM_PAGE], ignorePatterns: [] },
  { name: "tests-iso", targets: ISO_TESTS, ignorePatterns: [] },
  { name: "tooling", targets: ["tooling"], ignorePatterns: [] },
  { name: "root", targets: ["."], ignorePatterns: ["packages/*/*/", "tests/", "tooling/", `${DOM_PAGE}/`] },
] as const satisfies readonly EslintPart[];

// A parser that reads nothing: the enumeration needs every file a part lints, never its program, so no typed project
// loads. The parts test enumerates through this same function, so the runner and the coverage proof agree on the set.
const EMPTY_PROGRAM_PARSER: Linter.Parser = {
  parseForESLint: (text: string) => ({
    ast: {
      type: "Program",
      body: [],
      sourceType: "module",
      range: [0, text.length],
      loc: { start: { line: 1, column: 0 }, end: { line: 1, column: 0 } },
      tokens: [],
      comments: [],
    },
  }),
};

/** The files a part lints, as repo-relative POSIX paths, from ESLint's own enumeration with every rule filtered out. */
export async function enumeratedFiles(root: string, part: Pick<EslintPart, "targets" | "ignorePatterns">): Promise<string[]> {
  const eslint = new ESLint({
    cwd: root,
    flags: [ESLINT_CONFIG_FLAG],
    warnIgnored: false,
    ignorePatterns: [...part.ignorePatterns],
    ruleFilter: (): boolean => false,
    overrideConfig: { languageOptions: { parser: EMPTY_PROGRAM_PARSER } },
  });
  const results = await eslint.lintFiles([...part.targets]);
  return results.map(({ filePath }) => relative(root, filePath).replaceAll("\\", "/")).toSorted();
}

/** A part's files split into processes of at most `size`, in a stable order, each file in exactly one process. */
export function chunked(files: readonly string[], size: number): readonly (readonly string[])[] {
  return Array.from({ length: Math.ceil(files.length / size) }, (_, index) => files.slice(index * size, (index + 1) * size));
}

// A process either exits with a status, or a signal ends it: V8 aborts a process that exhausts its heap (SIGABRT, exit
// 134 through a shell) and the host's out-of-memory killer sends SIGKILL, so a signal is a memory verdict, not a lint one.
type PartOutcome = { readonly kind: "exited"; readonly status: number } | { readonly kind: "signalled"; readonly signal: NodeJS.Signals };

interface PartRun {
  readonly part: EslintPart;
  readonly outcome: PartOutcome;
  // The highest peak any of the part's processes last sampled; null only when every process ended before its first sample.
  readonly peakMiB: number | null;
  readonly wallSeconds: number;
  readonly files: number;
  readonly processes: number;
}

// The flags after `eslint` in the `lint:eslint` script, so a process lints exactly as `pnpm lint:eslint` does.
function lintScriptFlags(root: string): string[] {
  const manifest = z
    .object({ scripts: z.record(z.string(), z.string()) })
    .strip()
    .parse(JSON.parse(readFileSync(join(root, "package.json"), "utf8")));
  const [command, ...flags] = (manifest.scripts[ESLINT_LINT_SCRIPT] ?? "").split(" ");
  if (command !== "eslint") {
    throw new Error(`the ${ESLINT_LINT_SCRIPT} script no longer starts with eslint; teach scripts/eslint-parts.ts its new form`);
  }
  if (!flags.includes(ESLINT_CONFIG_FLAG)) {
    throw new Error(`the ${ESLINT_LINT_SCRIPT} script no longer passes --flag ${ESLINT_CONFIG_FLAG}; the enumeration would load another config`);
  }
  return flags;
}

// Each process of a part keeps one file of its own, holding its latest peak in KiB.
function peakMiBOf(dir: string): number | null {
  const kib = readdirSync(dir).map((file) => Number(readFileSync(join(dir, file), "utf8")));
  return kib.length === 0 ? null : Math.round(Math.max(...kib) / KIB_PER_MIB);
}

const describeOutcome = (outcome: PartOutcome): string => (outcome.kind === "exited" ? `exit ${outcome.status}` : `ended by ${outcome.signal}`);

function failedRun(run: PartRun): boolean {
  return run.outcome.kind === "signalled" || run.outcome.status !== 0;
}

async function runPart(root: string, scratch: string, flags: readonly string[], part: EslintPart): Promise<PartRun> {
  const peakDir = join(scratch, part.name);
  mkdirSync(peakDir);
  const files = await enumeratedFiles(root, part);
  const chunks = chunked(files, ESLINT_PART_FILES_PER_PROCESS);
  const preload = pathToFileURL(resolve(root, "scripts/eslint-peak.ts"));
  preload.searchParams.set(ESLINT_PEAK_DIR_PARAM, peakDir);
  const started = performance.now();
  const outcomes: PartOutcome[] = [];
  for (const chunk of chunks) {
    const result = spawnSync(process.execPath, [`--import=${preload.href}`, resolve(root, ESLINT_BIN), ...flags, ...chunk], {
      cwd: root,
      stdio: "inherit",
    });
    // spawnSync reports a status when the process exited and a signal when one ended it; a spawn error has neither and fails.
    outcomes.push(result.signal === null ? { kind: "exited", status: result.status ?? 1 } : { kind: "signalled", signal: result.signal });
  }
  const wallSeconds = Math.round((performance.now() - started) / MS_PER_SECOND);
  // Every process runs, so a lint finding in one still reports the next one's findings; the part fails on the first failure.
  const outcome = outcomes.find((entry) => entry.kind === "signalled" || entry.status !== 0) ?? { kind: "exited", status: 0 };
  return { part, outcome, peakMiB: peakMiBOf(peakDir), wallSeconds, files: files.length, processes: chunks.length };
}

// Part names on the command line run only those parts, to re-measure one; no names runs every part.
function selectedParts(names: readonly string[]): readonly EslintPart[] | null {
  const unknown = names.filter((name) => !ESLINT_PARTS.some((part) => part.name === name));
  if (unknown.length > 0) {
    console.error(`unknown eslint part: ${unknown.join(", ")}; pnpm ${ESLINT_PARTS_SCRIPT} takes ${ESLINT_PARTS.map((part) => part.name).join(", ")}`);
    return null;
  }
  return names.length === 0 ? ESLINT_PARTS : ESLINT_PARTS.filter((part) => names.includes(part.name));
}

async function main(): Promise<void> {
  const parts = selectedParts(process.argv.slice(2));
  if (parts === null) {
    process.exitCode = 1;
    return;
  }
  const flags = lintScriptFlags(ROOT);
  const scratch = mkdtempSync(join(tmpdir(), "orb-eslint-parts-"));
  try {
    const runs: PartRun[] = [];
    for (const part of parts) {
      console.log(
        `eslint part ${part.name}: ${part.targets.join(" ")}${part.ignorePatterns.length > 0 ? ` (ignoring ${part.ignorePatterns.length} patterns)` : ""}`,
      );
      const run = await runPart(ROOT, scratch, flags, part);
      console.log(
        `eslint part ${part.name}: ${run.files} files in ${run.processes} processes, ${describeOutcome(run.outcome)}, peak ${run.peakMiB ?? "unknown"} MiB, ${run.wallSeconds} s`,
      );
      runs.push(run);
    }
    const failed = runs.filter(failedRun);
    const over = runs.filter((run) => run.peakMiB !== null && run.peakMiB > ESLINT_PART_PEAK_BAR_MIB);
    for (const run of over) {
      console.error(
        `eslint part ${run.part.name} peaked at ${run.peakMiB} MiB, over the ${ESLINT_PART_PEAK_BAR_MIB} MiB bar: lower ESLINT_PART_FILES_PER_PROCESS or split the part in scripts/eslint-parts.ts`,
      );
    }
    for (const run of runs) {
      if (run.outcome.kind === "signalled") {
        console.error(
          `eslint part ${run.part.name} was ${describeOutcome(run.outcome)}, not by a lint finding: a heap abort (SIGABRT) or an out-of-memory kill (SIGKILL). ` +
            `Its last sampled peak was ${run.peakMiB ?? "unknown"} MiB against the ${ESLINT_PART_PEAK_BAR_MIB} MiB bar; lower ESLINT_PART_FILES_PER_PROCESS or split it`,
        );
      }
    }
    if (failed.length > 0) {
      console.error(`eslint failed in: ${failed.map((run) => run.part.name).join(", ")}`);
    }
    process.exitCode = failed.length > 0 || over.length > 0 ? 1 : 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  await main();
}
