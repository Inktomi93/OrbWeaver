// `orb/closed-model-ids` through the repository's resolved config (tooling/src/eslint/closed-model-ids.ts): in a curated or
// measured row file, a `model` pattern that names a model id one by one is refused in each anchored form, wherever the
// object holding it is written (a held match, a spread source, a conditional branch, a helper's argument or body), and
// so is one literal branch beside an open one; a pattern whose text cannot be read is refused too. A family pattern
// passes, including its root (`([.-]|$)`) and a `:variant` tail. Outside the row files the rule does not run. The `ids`
// half of a closed set is a type: tests/inference/capability/sources/rows.test-d.ts.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/closed-model-ids";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

const CURATED = "packages/inference/src/capability/sources/curated/probe.ts";
const MEASURED = "packages/inference/src/capability/sources/measured/probe.ts";
const TABLE = "packages/inference/src/capability/sources/models/probe.ts";

const DECLARATIONS = "declare const flag: boolean; declare function onCompat(row: object, onBareIds?: object): object[];";
const row = (match: string): string => `export const rows = [{ match: ${match}, generation: {} }];`;
// A template placeholder in the probe's source text.
const hole = (name: string): string => `$\{${name}}`;

// Each anchored spelling of a finite id set.
const CLOSED = [
  row('{ model: "^model-a$" }'),
  row('{ model: "^(model-a|model-b)$" }'),
  row('{ model: "^(?:model-a|model-b)$" }'),
  row('{ model: "^model-a$|^model-b$" }'),
  row('{ model: "^(vendor/)?model-(a|b)(-preview)?$" }'),
  row('{ model: "^model-[ab]$" }'),
  row('{ model: "^(model-a$|model-b$)" }'),
  row('{ model: "^(?!model-c)model-(a|b)$" }'),
  `const SET = "model-a|model-b"; ${row(`{ model: \`^(${hole("SET")})$\` }`)}`,
  `const PATTERN = "^model-a$"; ${row("{ model: PATTERN }")}`,
  row('{ model: "^model-" + "a$" }'),
  row('{ model: "^model-a$", provider: "openrouter" }'),
  row('{ model: "^model-a(-1|-2$|$)" }'),
  row('{ model: "^(model-5\\.5|model-5\\.4|model-x-.+)$" }'),
  row('{ model: "^(model-(?!x)[a-z]+|model-5\\.5)$" }'),
  // A match written outside the row's own `match` property.
  `const MATCH = { model: "^model-a$" }; ${row("MATCH")}`,
  `const BASE = { model: "^model-a$" }; ${row('{ ...BASE, provider: "openrouter" }')}`,
  row('flag ? { model: "^model-a$" } : { model: "^model-" }'),
  `const onVendor = (id: string) => ({ model: \`^${hole("id")}-(a|b)$\` }); ${row('onVendor("model")')}`,
  'export const rows = onCompat({ match: { model: "^model-" } }, { model: "^model-a$" });',
] as const;

// A family that must catch an unlisted generation: an open end, an unbounded quantifier, or an open branch.
const FAMILIES = [
  row('{ model: "^model-" }'),
  row('{ model: "^model-[0-9]+$" }'),
  row('{ model: "^model-.*-preview$" }'),
  row('{ model: "^model-a([.-]|$)" }'),
  row('{ model: "^model-a(-1|$)" }'),
  row('{ model: "^model-(5|6)([.-]|$)" }'),
  row('{ model: "^model-(a|b)(:[a-z-]+)?$" }'),
  row('{ model: "^model-(?!x)[a-z]+$" }'),
  row('{ model: "^model-(?!c).*" }'),
  row('{ model: "model-a$" }'),
  row('{ model: ".*" }'),
  `const HOSTS = { a: "vendor/" } as const; ${row(`{ model: \`^${hole('HOSTS["a"]')}model-\` }`)}`,
] as const;

const UNREAD = [row('{ model: ["model-a"].join("|") }'), `declare function built(): string; ${row("{ model: built() }")}`] as const;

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
  expect(
    found.filter(({ fatal }) => fatal === true),
    body,
  ).toEqual([]);
  return found.filter(({ ruleId }) => ruleId === RULE);
}

test.for([CURATED, MEASURED])("%s refuses each anchored closed set and passes each family", async (path) => {
  for (const closed of CLOSED) {
    const found = await findings(path, closed);
    expect(found, closed).toHaveLength(1);
    expect(found[0]?.message, closed).toContain("names model ids one by one");
  }
  for (const family of FAMILIES) {
    expect(await findings(path, family), family).toEqual([]);
  }
});

test("a model pattern built by a call is refused, because its shape cannot be read", async () => {
  for (const unread of UNREAD) {
    const found = await findings(MEASURED, unread);
    expect(found, unread).toHaveLength(1);
    expect(found[0]?.message, unread).toContain("static text");
  }
});

test("the rule runs only on the row files: a model table may spell its ids", async () => {
  expect(await findings(TABLE, CLOSED[1])).toEqual([]);
  // The control: the same row in a row file is refused.
  expect(await findings(CURATED, CLOSED[1])).toHaveLength(1);
});
