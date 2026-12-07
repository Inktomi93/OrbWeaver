// The only way a run gets its population. Exact files, never a pattern: a whole-tree mutation run cannot be spelled.
// A file may carry a line range (`<path>:12-20`, or `<path>:12` for one line), so a rerun covers only the lines whose
// survivors it checks. Tests default to the mirror directory, because a kit file reaches most of the suite through the
// server graph; `--with` adds suites to the mirror and `--tests` replaces it.
import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { UsageError } from "../../floor/cli/run-tool.ts";
import { classifyTestFilename, looksLikeTestFilename, runtimeForTestFamily } from "../../floor/testing/test-kinds.ts";
import { workerRefusalFor, workerThreadFilesIn } from "./worker-files.ts";

/** `,` too: Stryker's option lists are comma lists, so one inside a name would split it into two patterns. */
const PATTERN_CHARS = /[*?[\]{}!,]/u;
const SOURCE_FILE = /\.tsx?$/u;
const DECLARATION_FILE = ".d.ts";
const PACKAGE_SOURCE = /^packages\/(?<name>[^/]+)\/src(?<dir>\/.*)?$/u;
const TESTS_FLAG = "--tests";
const WITH_FLAG = "--with";
const TEST_FLAGS: readonly string[] = [TESTS_FLAG, WITH_FLAG];
const SANDBOX_RUNTIME = "vitest";
/** `<path>:12` or `<path>:12-20`: the lines of the file a run mutates. Stryker's own range is `from-to`, so one line doubles. */
const LINE_RANGE = /^(?<path>.+?):(?<from>\d+)(?:-(?<to>\d+))?$/u;

const USAGE = [
  "usage: pnpm test:mutation <file[:line[-line]]...> [--with <test-file-or-glob...> | --tests <test-file-or-glob...>]",
  "Mutates the named source files against the tests in the directory that mirrors each file.",
  "A survivor or NoCoverage mutant can be caught by a test outside that mirror, such as a .suite test: add it with --with, or replace the mirror with --tests.",
  "A line range limits the mutants to those lines, so a rerun that checks a few survivors does not run the whole file again.",
].join("\n");

export interface MutationPlan {
  readonly files: readonly string[];
  readonly tests: readonly string[];
  /** Stryker's `mutate` entries, present only when a file carries a line range. Otherwise `files` is the whole list. */
  readonly mutate?: readonly string[];
  /** True when a named file runs in a worker thread: its mutants are measured with no per-test coverage (`worker-files.ts`). */
  readonly workerThread: boolean;
}

interface NamedFile {
  readonly path: string;
  /** Stryker's `from-to`, absent for a whole file. */
  readonly range: string | undefined;
}

function namedFileOf(arg: string): NamedFile {
  const groups = LINE_RANGE.exec(arg)?.groups;
  if (groups === undefined) {
    return { path: arg, range: undefined };
  }
  const from = groups["from"] ?? "";
  return { path: groups["path"] ?? arg, range: `${from}-${groups["to"] ?? from}` };
}

function refusalFor(path: string, root: string): string | null {
  const fromRoot = relative(root, resolve(root, path));
  if (PATTERN_CHARS.test(path)) {
    return "is a pattern; name exact files";
  }
  if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) {
    return "is outside this checkout";
  }
  if (statSync(resolve(root, path), { throwIfNoEntry: false })?.isFile() !== true) {
    return "is not a file";
  }
  if (!SOURCE_FILE.test(path) || path.endsWith(DECLARATION_FILE)) {
    return "is not TypeScript source";
  }
  if (looksLikeTestFilename(path)) {
    return "is a test; name the source file it covers";
  }
  const workerRefusal = workerRefusalFor(fromRoot);
  if (workerRefusal !== null) {
    return `runs only in a worker thread the run cannot reach: ${workerRefusal}`;
  }
  return PACKAGE_SOURCE.test(dirname(fromRoot)) ? null : "is not package source; the tooling suites cannot run in a sandbox";
}

// The sandbox is a copy of the checkout's dependency store, and a Playwright build run inside it writes back through that store.
// Only Vitest suites run there, so a CT, e2e or type spec named by `--tests` is refused instead of starting a build.
function sandboxRefusalFor(entry: string): string | null {
  const classified = classifyTestFilename(entry);
  const runtime = classified === undefined ? SANDBOX_RUNTIME : runtimeForTestFamily(classified.definition.family);
  return runtime === SANDBOX_RUNTIME ? null : `${entry} runs under ${runtime}; the mutation sandbox runs Vitest suites only`;
}

/** The `tests/` directory that mirrors a checkout-relative package source file, whether or not it exists. */
export function mirrorDir(file: string): string | null {
  const groups = PACKAGE_SOURCE.exec(dirname(file))?.groups;
  return groups === undefined ? null : join("tests", groups["name"] ?? "", groups["dir"] ?? "");
}

function mirrorGlob(file: string, root: string): string | null {
  const mirror = mirrorDir(file);
  return mirror !== null && existsSync(join(root, mirror)) ? join(mirror, "**", "*.test.ts") : null;
}

/** The mirror globs of `files`. A file with no mirror is a refusal, unless `--with` names suites for it. */
function mirrorGlobs(files: readonly string[], root: string, extra: boolean): readonly string[] {
  const globs = files.map((file) => ({ file, glob: mirrorGlob(file, root) }));
  const unmirrored = globs.filter(({ glob }) => glob === null).map(({ file }) => file);
  if (unmirrored.length > 0 && !extra) {
    throw new UsageError([`no test directory mirrors ${unmirrored.join(", ")}; name the tests with ${TESTS_FLAG} or ${WITH_FLAG}`, USAGE].join("\n"));
  }
  return [...new Set(globs.flatMap(({ glob }) => (glob === null ? [] : [glob])))];
}

/** The named files as checkout-relative paths and the tests to run them against, or a refusal naming each bad argument. */
export function planMutationRun(args: readonly string[], root: string): MutationPlan {
  const flag = args.findIndex((arg) => TEST_FLAGS.includes(arg));
  const named = (flag === -1 ? args : args.slice(0, flag)).map(namedFileOf);
  const tests = flag === -1 ? [] : args.slice(flag + 1);
  if (named.length === 0 || (flag !== -1 && tests.length === 0) || tests.some((entry) => TEST_FLAGS.includes(entry))) {
    throw new UsageError(USAGE);
  }
  const refusals = [
    ...named.flatMap(({ path }) => {
      const refusal = refusalFor(path, root);
      return refusal === null ? [] : [`${path} ${refusal}`];
    }),
    ...tests.flatMap((entry) => sandboxRefusalFor(entry) ?? []),
  ];
  if (refusals.length > 0) {
    throw new UsageError([...refusals, USAGE].join("\n"));
  }
  const files = named.map(({ path }) => relative(root, resolve(root, path)));
  const added = flag !== -1 && args[flag] === WITH_FLAG;
  const ranged = named.some(({ range }) => range !== undefined);
  const mutate = named.map(({ range }, index) => (range === undefined ? (files[index] ?? "") : `${files[index] ?? ""}:${range}`));
  const chosen = flag === -1 || added ? [...mirrorGlobs(files, root, added), ...tests] : tests;
  return { files, tests: chosen, workerThread: workerThreadFilesIn(files).length > 0, ...(ranged ? { mutate } : {}) };
}
