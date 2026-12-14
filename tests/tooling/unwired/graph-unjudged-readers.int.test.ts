// The build judges the files of knip's projects, but the merged program holds more: a showcase bundle, a drizzle
// config. Those are real readers, so a member only they read is read, while their own declarations get no row.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { FRESH_BUILD } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphTree, LIB, lensRun, WORLD } from "./_planted.ts";

const AUTHOR = "packages/showcase-plugins/tsconfig.author-main.json";
const SHOWN = `${GRAPH_SOURCE}/shown.ts`;
const BUNDLE = "packages/showcase-plugins/bundles/demo/main.ts";

const TREE: Readonly<Record<string, string>> = {
  ...graphTree({
    [SHOWN]: 'export interface Shown { readonly label: string; readonly spare: string }\nexport const shown: Shown = { label: "l", spare: "s" };',
  }),
  "tsconfig.json": JSON.stringify({ files: [], references: [{ path: WORLD }, { path: AUTHOR }] }),
  [AUTHOR]: plantedTsconfig({ lib: LIB, include: ["bundles/*/main.ts"] }),
  [BUNDLE]: [
    'import { shown } from "../../../a/src/shown.ts";',
    "interface BundleOwn { readonly unread: string }",
    'const own: BundleOwn = { unread: "u" };',
    "export const label = shown.label + String(own);",
  ].join("\n"),
};

// A showcase bundle's read is a product read: plugin makers build on what the bundles use, so `label` is used,
// while `spare`, which nothing reads, stays write-only. The bundle's own member is no row at all.
test("a member only an unjudged showcase bundle reads is used, and the bundle's own members get no row", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await lensRun("graph", await plantedTree(TREE), { options: { ...FRESH_BUILD, why: [{ kind: "member", owner: "Shown", name: "label" }] } });
  expect(scan.session.why.map(({ role, site }) => [role, site.slice(0, site.lastIndexOf(":"))])).toEqual([
    ["write", SHOWN],
    ["read", BUNDLE],
  ]);
  expect(scan.members.unwired.map(({ key }) => key)).toEqual([`${SHOWN}:Shown.spare`]);
});
