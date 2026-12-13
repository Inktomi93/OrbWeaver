// `orb/no-inline-union-alias` over a planted production tree: a three-member string-literal alias is refused, and so is
// a two-member string union that another production module also spells inline; a pair one module spells alone, a key
// list handed to `Pick` or to `Omit` in a heritage clause, a type assertion's expected type and a union derived from a tuple pass.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { inlineUnionAliasRule, inlineUnionPairs } from "../../tooling/src/eslint/inline-union.ts";
import { productionModules } from "../../tooling/src/eslint/production-modules.ts";

const RULE = "orb/no-inline-union-alias";
const PROBE = "packages/probe/src/probe.ts";

const TREE = {
  "packages/embed/src/side.ts": 'export type EmbedSide = "query" | "document";\n',
  "packages/roles/src/client.ts": 'export interface EmbedCall {\n  readonly inputType?: "document" | "query" | undefined;\n}\n',
  "packages/sort/src/order.ts": 'export type Order = "asc" | "desc";\n',
  "packages/pick/src/picked.ts": 'interface Row {\n  readonly id: string;\n  readonly name: string;\n}\nexport type Named = Pick<Row, "id" | "name">;\n',
  "packages/omit/src/omitted.ts":
    'interface Skin {\n  readonly tone: string;\n  readonly ink: string;\n  readonly size: number;\n}\nexport interface Sized extends Omit<Skin, "tone" | "ink"> {}\n',
};

async function findings(plantedTree: (files: Readonly<Record<string, string>>) => Promise<string>, source: string): Promise<readonly Linter.LintMessage[]> {
  const root = await plantedTree({ ...TREE, [PROBE]: source });
  const pairs = inlineUnionPairs(productionModules(root));
  const found = new Linter({ cwd: root }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: { orb: { rules: { "no-inline-union-alias": inlineUnionAliasRule(() => pairs) } } },
      languageOptions: { parser: tseslint.parser },
      rules: { [RULE]: "error" },
    },
    { filename: join(root, PROBE) },
  );
  expect(found).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE);
}

test("the index keys each inline pair to the modules that spell it, and skips a key list", async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  const pairs = inlineUnionPairs(productionModules(root));
  expect([...(pairs.get(JSON.stringify(["document", "query"])) ?? [])].toSorted()).toEqual(["packages/embed/src/side.ts", "packages/roles/src/client.ts"]);
  expect([...(pairs.get(JSON.stringify(["asc", "desc"])) ?? [])]).toEqual(["packages/sort/src/order.ts"]);
  expect(pairs.has(JSON.stringify(["id", "name"]))).toBe(false);
  expect(pairs.has(JSON.stringify(["ink", "tone"]))).toBe(false);
});

test.for([
  { name: "a pair another module spells as an alias", source: 'export type Side = "document" | "query";', other: "packages/embed/src/side.ts" },
  {
    name: "a pair another module spells, in a parameter beside undefined",
    source: 'export function embed(side: "query" | "document" | undefined): string {\n  return side ?? "";\n}',
    other: "packages/embed/src/side.ts",
  },
  {
    name: "a pair handed to Exclude as the type its members are taken from",
    source: 'export type Side = Exclude<"document" | "query", never>;',
    other: "packages/embed/src/side.ts",
  },
  {
    name: "a pair handed to Extract as the type its members are taken from",
    source: 'export interface Sided {\n  readonly side: Extract<"query" | "document", string>;\n}',
    other: "packages/embed/src/side.ts",
  },
  {
    name: "a pair another module spells once, in a property",
    source: 'export interface Sorted {\n  readonly order: "desc" | "asc";\n}',
    other: "packages/sort/src/order.ts",
  },
])("refuses $name", async ({ source, other }, { plantedTree }) => {
  const found = await findings(plantedTree, source);
  expect(found.map(({ message }) => message)).toEqual([expect.stringContaining(`is spelled inline here and in ${other}`)]);
});

test("refuses a string-literal alias of three members", async ({ plantedTree }) => {
  const found = await findings(plantedTree, 'export type Mode = "draft" | "sent" | "held";');
  expect(found.map(({ message }) => message)).toEqual([expect.stringContaining("never re-spelled as an inline alias")]);
});

test.for([
  { name: "a pair no other module spells", source: 'export type Fate = "kept" | "lost";' },
  {
    name: "a key list handed to Pick",
    source: 'interface Row {\n  readonly id: string;\n  readonly name: string;\n}\nexport type Named = Pick<Row, "name" | "id">;',
  },
  {
    name: "a key list handed to Omit in an interface heritage clause",
    source: 'interface Paint {\n  readonly tone: string;\n  readonly ink: string;\n}\nexport interface Plain extends Omit<Paint, "ink" | "tone"> {}',
  },
  { name: "a union derived from a tuple", source: 'const SIDES = ["query", "document"] as const;\nexport type Side = (typeof SIDES)[number];' },
  { name: "a pair of non-string members", source: "export type Bit = 0 | 1;" },
  {
    name: "a pair pinned as the expected type of a type assertion",
    source: 'declare function expectTypeOf<T>(): { toEqualTypeOf<U>(): void };\nexpectTypeOf<string>().toEqualTypeOf<"query" | "document">();',
  },
])("passes $name", async ({ source }, { plantedTree }) => {
  expect(await findings(plantedTree, source)).toEqual([]);
});
