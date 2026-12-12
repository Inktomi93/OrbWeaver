// The generated-files table against the tree: every module a row's generator imports is a source of that row, plumbing
// or a declared validation-only import, so a generator that gains an input fails here until its row names it; every
// output glob names a tracked file; and every freshness entry names a tracked test or a declared package script.
import { readdirSync, readFileSync } from "node:fs";
import { join, normalize } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { execGit } from "@orb/tooling/floor/git/git";
import { cruise } from "dependency-cruiser";
import { z } from "zod";
import dependencyCruiser from "../../../.dependency-cruiser.ts";
import { matching, pathspecs } from "../../../tooling/src/generated-files/match.ts";
import type { GeneratedFileRow } from "../../../tooling/src/generated-files/table.ts";
import { GENERATED_FILES, GENERATOR_PLUMBING } from "../../../tooling/src/generated-files/table.ts";

const MANIFEST = z.object({ name: z.string(), scripts: z.record(z.string(), z.string()).optional() });
const CRUISE = z.object({
  modules: z.array(z.object({ source: z.string(), coreModule: z.boolean().optional(), couldNotResolve: z.boolean().optional() })),
});
// The module a package script runs: `node <file>.ts`, relative to the package.
const NODE_SCRIPT = /^node (\S+\.ts)(?:\s|$)/u;
const PNPM_FILTER = "--filter";

interface Script {
  readonly directory: string;
  readonly body: string;
}

function packageScripts(repoRoot: string): ReadonlyMap<string, string> {
  const directories = readdirSync(join(repoRoot, "packages"), { withFileTypes: true }).filter((entry) => entry.isDirectory());
  return new Map(
    directories.map(({ name }) => {
      const manifest = MANIFEST.parse(JSON.parse(readFileSync(join(repoRoot, "packages", name, "package.json"), "utf8")));
      return [manifest.name, join("packages", name)] as const;
    }),
  );
}

// The package script a `pnpm [--filter <package>] <script>` command runs, or null for a command pnpm does not run.
function scriptOf(repoRoot: string, command: readonly string[]): Script | null {
  const [bin, ...args] = command;
  if (bin !== "pnpm") {
    return null;
  }
  const filtered = args[0] === PNPM_FILTER;
  const directory = filtered ? packageScripts(repoRoot).get(args[1] ?? "") : ".";
  const name = filtered ? args[2] : args[0];
  if (directory === undefined || name === undefined) {
    throw new Error(`${command.join(" ")} names no workspace package`);
  }
  const body = MANIFEST.parse(JSON.parse(readFileSync(join(repoRoot, directory, "package.json"), "utf8"))).scripts?.[name];
  if (body === undefined) {
    throw new Error(`${command.join(" ")} names no script of ${directory}/package.json`);
  }
  return { directory, body };
}

// The module a row's command runs.
function generatorEntry(repoRoot: string, row: GeneratedFileRow): string {
  const script = scriptOf(repoRoot, row.command);
  const [directory, line] = script === null ? [".", row.command.join(" ")] : [script.directory, script.body];
  const entry = NODE_SCRIPT.exec(line)?.[1];
  if (entry === undefined) {
    throw new Error(`${row.name}: ${line} runs no node module`);
  }
  return normalize(join(directory, entry));
}

// The repository modules `entry` imports, itself included, as dependency-cruiser resolves them for the house config.
async function importClosure(entry: string): Promise<string[]> {
  const options = { ...dependencyCruiser.options, ruleSet: { forbidden: [] }, validate: false, outputType: "json" as const };
  const { output } = await cruise([entry], options, dependencyCruiser.options.enhancedResolveOptions);
  return CRUISE.parse(typeof output === "string" ? JSON.parse(output) : output)
    .modules.filter((module) => module.coreModule !== true && module.couldNotResolve !== true && !module.source.includes("node_modules/"))
    .map((module) => module.source);
}

// The closure modules a row does not account for.
function unaccounted(closure: readonly string[], row: GeneratedFileRow): string[] {
  const accounted = [...row.sources, ...row.outputs, ...GENERATOR_PLUMBING, ...(row.validationOnly ?? [])];
  const covered = new Set(matching(closure, accounted));
  return closure.filter((path) => !covered.has(path));
}

test.for(GENERATED_FILES.map((row) => [row.name, row] as const))(
  "%s: every module its generator imports is a source, plumbing or validation-only",
  async ([, row], { repoRoot }) => {
    const closure = await importClosure(generatorEntry(repoRoot, row));
    expect(closure).toContain(generatorEntry(repoRoot, row));
    expect(unaccounted(closure, row)).toEqual([]);
    // The control: without its sources, the row leaves its own generator unaccounted.
    expect(unaccounted(closure, { ...row, sources: [] })).toContain(generatorEntry(repoRoot, row));
  },
);

test("every output glob names a tracked file, and every freshness entry a tracked test or a declared script", ({ repoRoot }) => {
  const tracked = execGit(repoRoot, ["ls-files", "-z"]).split("\0");
  const outputless = GENERATED_FILES.flatMap((row) => row.outputs).filter((glob) => matching(tracked, [glob]).length === 0);
  expect(outputless).toEqual([]);
  // The hook stages outputs through git pathspecs, so git must read each output glob as the matcher does.
  const disagreeing = GENERATED_FILES.flatMap((row) => row.outputs).filter((glob) => {
    const listed = execGit(repoRoot, ["ls-files", "-z", "--", ...pathspecs([glob])])
      .split("\0")
      .filter((path) => path !== "");
    return listed.join("\n") !== matching(tracked, [glob]).join("\n");
  });
  expect(disagreeing).toEqual([]);
  const unresolved = GENERATED_FILES.flatMap((row) => {
    if (row.freshness === null) {
      return [];
    }
    const resolves = row.freshness.startsWith("pnpm ") ? scriptOf(repoRoot, row.freshness.split(" ")) !== null : tracked.includes(row.freshness);
    return resolves ? [] : [row.freshness];
  });
  expect(unresolved).toEqual([]);
  // The control: a misspelled script refuses.
  expect(() => scriptOf(repoRoot, ["pnpm", "check:no-such-script"])).toThrow("names no script of ./package.json");
});
