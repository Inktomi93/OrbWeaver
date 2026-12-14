// `orb/model-id-branch` through the repository's resolved config (tooling/src/eslint/model-id-branch.ts): in a curated or
// measured row file, code that branches on a model id is refused in each spelling (a regex literal, a built `RegExp`, a
// string test given literal text, and a comparison or `switch` setting an id's name against literal text), while a
// table predicate that compares a fact passes. Outside the row files the rule does not run.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/model-id-branch";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

const CURATED = "packages/inference/src/capability/sources/curated/probe.ts";
const MEASURED = "packages/inference/src/capability/sources/measured/probe.ts";
const TABLE = "packages/inference/src/capability/sources/models/probe.ts";

const DECLARATIONS =
  "declare const model: string; declare const row: { readonly model: string }; declare function idsOf(keep: (facts: { samplers: string }) => boolean): string[];";

// Each spelling of a branch on a model id.
const BRANCHES = [
  'export const takes = model.startsWith("gpt-5");',
  'export const takes = row.model.includes("claude");',
  'export const takes = model.endsWith("-mini");',
  "export const takes = /^gpt-5/u.test(model);",
  'export const pattern = new RegExp("^o[0-9]");',
  'export const pattern = RegExp("^o[0-9]");',
  'export const takes = model === "gpt-5";',
  'export const takes = "claude-opus-4-7" !== row.model;',
  'export function samplers(): string[] { switch (model) { case "gpt-5": return []; default: return ["temperature"]; } }',
  'export function samplers(): string[] { if (model === "gpt-5") { return []; } return ["temperature"]; }',
] as const;

// A table predicate reads a fact field, and a row's match pattern is text the row compiler reads.
const FACT_READS = [
  'export const ids = idsOf(({ samplers }) => samplers === "refused");',
  'export const rows = [{ match: { model: "^gpt-5" }, generation: {} }];',
  "export const sameRow = (a: string, b: string): boolean => a === b;",
] as const;

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, CURATED));
}, 120_000);

async function findings(path: string, body: string): Promise<readonly Linter.LintMessage[]> {
  const filename = join(ROOT, path);
  const config = await resolvedConfig(eslint, filename);
  const found = new Linter({ cwd: ROOT }).verify(
    `${DECLARATIONS}\n${body}\n`,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false } },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename },
  );
  expect(found, body).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE);
}

test.for([CURATED, MEASURED])("%s refuses each branch on a model id and passes each fact read", async (path) => {
  for (const branch of BRANCHES) {
    const found = await findings(path, branch);
    expect(found.length, branch).toBeGreaterThan(0);
    expect(found[0]?.message, branch).toContain("Branching on a model id");
  }
  for (const read of FACT_READS) {
    expect(await findings(path, read), read).toEqual([]);
  }
});

test("the rule runs only on the row files: a model table may spell its keys", async () => {
  expect(await findings(TABLE, BRANCHES[0])).toEqual([]);
  // The control: the same branch in a row file is refused.
  expect(await findings(CURATED, BRANCHES[0])).toHaveLength(1);
});
