// `orb/model-id-branch` through the repository's resolved config (tooling/src/eslint/model-id-branch.ts): in a curated or
// measured row file, code that branches on a model id is refused in each spelling, and a read of a fact, a field name or
// a path passes. The rule knows an id by its type, so the probes compile in one inference program and each id is typed
// as production types it. Outside the row files the rule does not run.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import ts from "typescript";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { scaledBudget } from "./_load-budget.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/model-id-branch";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });
const TIMEOUT = scaledBudget(120_000);
const CASE_TIMEOUT = { timeout: TIMEOUT };

const CURATED = "packages/inference/src/capability/sources/curated";
const MEASURED = "packages/inference/src/capability/sources/measured";
const TABLE = "packages/inference/src/capability/sources/models";

// The ids as production types them: a vetted id, a row query's lookup text, a table key, and fact tables beside them.
const HEADER = `import type { ModelId } from "@orb/kit/ids";
import type { RowQuery } from "#src/contract/capability.ts";
import type { CapabilityOverride } from "@orb/contracts/inference";
import type { CompiledRow } from "#src/contract/capability.ts";
import type { AnthropicModelKey } from "../models/anthropic.ts";
import type { overlayRows } from "../serving-tags.ts";
export declare const model: ModelId;
export declare const row: RowQuery;
export declare const override: CapabilityOverride;
export declare const compiled: CompiledRow;
export declare const overlayKey: Parameters<typeof overlayRows>[0];
export declare const maybe: RowQuery | undefined;
export declare const key: AnthropicModelKey;
export declare const ids: readonly ModelId[];
export declare const PREFIXES: readonly string[];
export declare const PATTERN: RegExp;
export declare const sampling: Readonly<Record<string, number>>;
export declare const samplers: readonly string[];
export declare function modelKeyOf(id: ModelId): string;
export declare function idsOf(keep: (facts: { samplers: string }) => boolean): string[];
`;

// Each spelling of a branch on a model id.
const BRANCHES = {
  "a prefix test": 'export const takes = model.startsWith("gpt-5");',
  "a substring test on a query's id": 'export const takes = row.model.includes("claude");',
  "a suffix test": 'export const takes = model.endsWith("-mini");',
  "a regex literal": "export const takes = /^gpt-5/u.test(model);",
  "a built RegExp": 'export const pattern = new RegExp("^o[0-9]");',
  "a called RegExp": 'export const pattern = RegExp("^o[0-9]");',
  "an equality": 'export const takes = model === "gpt-5";',
  "an inequality with the literal first": 'export const takes = "claude-opus-4-7" !== row.model;',
  "a switch": 'export function samplersOf(): string[] { switch (model) { case "gpt-5": return []; default: return ["temperature"]; } }',
  "an if": 'export function samplersOf(): string[] { if (model === "gpt-5") { return []; } return ["temperature"]; }',
  "a list's membership": 'export const takes = ["gpt-5", "o3"].includes(model);',
  "a set's membership": 'export const takes = new Set(["gpt-5"]).has(model);',
  "a prefix list": "export const takes = PREFIXES.some((prefix) => model.startsWith(prefix));",
  "a folded spelling": 'export const takes = model.toLowerCase() === "gpt-5";',
  "an optional read": 'export const takes = maybe?.model === "gpt-5";',
  "an optional computed read": 'export const takes = maybe?.["model"] === "gpt-5";',
  "a call given the id": 'export const takes = modelKeyOf(model) === "gpt-5";',
  "a slice": 'export const takes = model.slice(0, 5) === "gpt-5";',
  "a pattern declared elsewhere": "export const takes = PATTERN.test(model);",
  "an alias": 'const slug = model;\nexport const takes = slug === "gpt-5";',
  "a parameter fed the id": 'export const takes = ((modelName: string) => modelName === "gpt-5")(model);',
  "a locale comparison": 'export const takes = model.localeCompare("gpt-5") === 0;',
  "a table key": 'export const takes = key === "claude-instant-1.2";',
  "a callback over ids": 'export const takes = ids.some((id: string) => id === "gpt-5");',
  "a constant's text": 'const GPT_5 = "gpt-5";\nexport const takes = model === GPT_5;',
  "a row's id list": 'export const takes = override.match?.ids?.some((id) => id === "gpt-5");',
  "a row's first id": 'export const takes = override.match?.ids?.[0] === "gpt-5";',
  "a compiled row's folded keys":
    'export function takes(): boolean { for (const key of compiled.ids ?? []) { if (key === "gpt-5") { return true; } } return false; }',
  "an overlay's model key": 'export const takes = overlayKey.startsWith("gpt-5");',
} as const;

// A table predicate reads a fact field, a row's match pattern is text the row compiler reads, and a field name or a
// path is not a model id.
const PASSES = {
  "a fact predicate": 'export const chosen = idsOf(({ samplers: stated }) => stated === "refused");',
  "a row's match pattern": 'export const rows = [{ match: { model: "^gpt-5" }, generation: {} }];',
  "two strings compared": "export const sameRow = (a: string, b: string): boolean => a === b;",
  "a field name": 'export const kept = Object.entries(sampling).filter(([name]) => name === "temperature");',
  "a renamed field": 'export const wire = Object.keys(sampling).map((name) => (name === "topP" ? "top_p" : name));',
  "a fact list's membership": 'export const takes = samplers.includes("temperature");',
  "a path test": 'export const inDocs = "docs/law/model-matrix-anthropic.md".startsWith("docs/");',
  "an id looked up in a table": "export const known = ids.length > 0 && modelKeyOf(model).length > 0;",
} as const;

interface Probe {
  readonly path: string;
  readonly source: string;
}

const probes = new Map<string, Probe>();
const probe = (dir: string, form: string, body: string): Probe => {
  const made = { path: `${dir}/zz-${form.replaceAll(/[^a-z]+/gu, "-")}.ts`, source: `${HEADER}${body}\n` };
  probes.set(made.path, made);
  return made;
};

const cases = [CURATED, MEASURED].flatMap((dir) => [
  ...Object.entries(BRANCHES).map(([form, body]) => ({ dir, form, refused: true, probe: probe(dir, form, body) })),
  ...Object.entries(PASSES).map(([form, body]) => ({ dir, form, refused: false, probe: probe(dir, `pass ${form}`, body) })),
]);
const tableProbe = probe(TABLE, "table", BRANCHES["a prefix test"]);

let program: ts.Program;

// One inference program over every probe: the package's compiler options and its import resolution.
beforeAll(async () => {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    join(ROOT, "packages/inference/tsconfig.json"),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic): never => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );
  const options = { ...(parsed?.options ?? {}), noEmit: true };
  const host = ts.createCompilerHost(options, true);
  const sources = new Map([...probes.values()].map(({ path, source }) => [join(ROOT, path), source]));
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, onError, create): ts.SourceFile | undefined => {
    const source = sources.get(name);
    return source === undefined ? read(name, version, onError, create) : ts.createSourceFile(name, source, version, true, ts.ScriptKind.TS);
  };
  const exists = host.fileExists.bind(host);
  host.fileExists = (name): boolean => sources.has(name) || exists(name);
  program = ts.createProgram([...sources.keys()], options, host);
  await eslint.calculateConfigForFile(join(ROOT, CURATED, "zz.ts"));
}, TIMEOUT);

async function findings({ path, source }: Probe): Promise<readonly Linter.LintMessage[]> {
  const filename = join(ROOT, path);
  const config = await resolvedConfig(eslint, filename);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, programs: [program] } },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename },
  );
  expect(found, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE);
}

// The first semantic check pays for the program's type pass.
test("every probe compiles, so each id is typed as production types it", CASE_TIMEOUT, () => {
  const errors = [...probes.values()].flatMap(({ path }) =>
    program
      .getSemanticDiagnostics(program.getSourceFile(join(ROOT, path)))
      .map((diagnostic) => `${path}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`),
  );
  expect(errors).toEqual([]);
});

test("a row file refuses each branch on a model id and passes each read of a fact, a field name or a path", CASE_TIMEOUT, async () => {
  const actual: unknown[] = [];
  const expected: unknown[] = [];
  for (const { dir, form, refused, probe: made } of cases) {
    const found = await findings(made);
    actual.push({ dir, form, refused: found.length > 0, message: found[0]?.message.startsWith("Branching on a model id") ?? refused });
    expected.push({ dir, form, refused, message: refused });
  }
  expect(actual).toEqual(expected);
});

test("the rule runs only on the row files: a model table may spell its keys", CASE_TIMEOUT, async () => {
  expect(await findings(tableProbe)).toEqual([]);
  // The control: the same branch in a row file is refused.
  expect(await findings(probes.get(`${CURATED}/zz-a-prefix-test.ts`) ?? tableProbe)).toHaveLength(1);
});
