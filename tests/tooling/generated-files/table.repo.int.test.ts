// The generated-files table against the tree: a row's imports are its generator's import closure, one glob per directory:
// every module the generator imports is an import of its row, plumbing or a declared validation-only import, and every
// import glob reaches a module the generator imports, so a generator that gains or drops an input fails here until its
// row follows. Every read and output glob names tracked files, and every freshness entry a tracked test or a script.

import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { execGit } from "@orb/tooling/floor/git/git";
import { cruise } from "dependency-cruiser";
import { z } from "zod";
import dependencyCruiser from "../../../.dependency-cruiser.ts";
import { matching, pathspecs } from "../../../tooling/src/generated-files/match.ts";
import type { GeneratedFileRow } from "../../../tooling/src/generated-files/table.ts";
import { GENERATED_FILES, GENERATOR_PLUMBING } from "../../../tooling/src/generated-files/table.ts";
import { generatorEntry, scriptOf } from "./_generator-commands.ts";

const CRUISE = z.object({
  modules: z.array(z.object({ source: z.string(), coreModule: z.boolean().optional(), couldNotResolve: z.boolean().optional() })),
});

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
  const accounted = [...row.imports, ...row.outputs, ...GENERATOR_PLUMBING, ...(row.validationOnly ?? [])];
  const covered = new Set(matching(closure, accounted));
  return closure.filter((path) => !covered.has(path));
}

test.for(GENERATED_FILES.map((row) => [row.name, row] as const))("%s: its imports are its generator's import closure", async ([, row], { repoRoot }) => {
  const closure = await importClosure(generatorEntry(repoRoot, row));
  expect(closure).toContain(generatorEntry(repoRoot, row));
  expect(unaccounted(closure, row)).toEqual([]);
  expect(nonEmpty(row.imports).filter((glob) => matching(closure, [glob]).length === 0)).toEqual([]);
  // The control: without its imports, the row leaves its own generator unaccounted.
  expect(unaccounted(closure, { ...row, imports: [] })).toContain(generatorEntry(repoRoot, row));
});

test("every output and read glob names a tracked file, and every freshness entry a tracked test or a declared script", ({ repoRoot }) => {
  const tracked = execGit(repoRoot, ["ls-files", "-z"]).split("\0");
  const outputless = nonEmpty(GENERATED_FILES.flatMap((row) => row.outputs)).filter((glob) => matching(tracked, [glob]).length === 0);
  expect(outputless).toEqual([]);
  expect(nonEmpty(GENERATED_FILES.flatMap((row) => row.reads)).filter((glob) => matching(tracked, [glob]).length === 0)).toEqual([]);
  // The hook stages outputs through git pathspecs, so git must read each output glob as the matcher does.
  const disagreeing = nonEmpty(GENERATED_FILES.flatMap((row) => row.outputs)).filter((glob) => {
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
