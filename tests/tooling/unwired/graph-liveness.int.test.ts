// Which units the product reaches: from the entries, through run edges a unit's body holds; a unit reached only
// through a type position is type-only, one a kept JSDoc tag names is kept by ruling, and a doc link to a name no
// declaration has is stale.
import { expect, test } from "@orb/testkit/tooling";
import type { Bucket, GraphScan } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, ZOD_MODULE } from "./_planted.ts";

const MAIN = `${GRAPH_SOURCE}/main.ts`;
const LIB = `${GRAPH_SOURCE}/lib.ts`;
const KEEP_TAG = "keep";
const labels = (scan: GraphScan, bucket: Bucket): readonly string[] => scan.analysis[bucket].map(({ label }) => label);

test("an entry reaches what it runs; a typeof-only unit is type-only, a tagged one kept, the rest dead", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    {
      [MAIN]: ['import { run, type Shape } from "./lib.ts";', "const shape: Shape = { a: 1 };", "run(shape);"].join("\n"),
      [LIB]: [
        "const helper = (): number => 1;",
        "/** Replaces {@link orphan}. */",
        "export const run = (_: object): number => helper();",
        "export const DEFAULTS = { a: 1 };",
        "export type Shape = typeof DEFAULTS;",
        "export const orphan = (): number => 2;",
        `/** @${KEEP_TAG} */`,
        "export const tagged = (): number => 3;",
      ].join("\n"),
    },
    { entries: [MAIN], tags: [KEEP_TAG] },
  );
  // a dead unit's note names the docs that link it, so a delete fixes them too
  expect(scan.analysis.dead.map(({ label, note }) => [label, note])).toEqual([
    [`${LIB}:orphan`, expect.stringMatching(new RegExp(`^doc links from \\S*${LIB}$`, "u"))],
  ]);
  expect(labels(scan, "type-only")).toEqual([`${LIB}:DEFAULTS`]);
  expect(labels(scan, "kept-by-ruling")).toContain(`${LIB}:tagged`);
});

// An out-of-scope link that resolves to one declaration is a valid cite and no row: `inner`, and `Box.size`, though two
// types declare `size`. A qualified link resolves through its whole path. `twin` bare and `Pair.left` are ambiguous, since
// two holders declare each. `Box.depth` resolves to nothing, because only `Crate` declares `depth`.
test("a doc link to a name nothing declares is stale; one out of scope is cross-scope only when two holders declare its name or its path ends at nothing", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    {
      [MAIN]: [
        "/** Calls {@link Gone}, {@link inner}, {@link twin}, {@link Box.size}, {@link Box.depth}, {@link Pair.left}, {@link Cap.ceiling} and {@link Cap.size}. */",
        "export const run = (): number => 1;",
        "run();",
      ].join("\n"),
      ...ZOD_MODULE,
      [LIB]: [
        'import { z } from "zod";',
        // a schema's inferred type holds the schema's keys: a link through the type names the key
        "export const capSchema = z.strictObject({ ceiling: z.number() });",
        "export type Cap = z.infer<typeof capSchema>;",
        "export const outer = (): number => {",
        "  const inner = (): number => 1;",
        "  const twin = (): number => 2;",
        "  return inner() + twin();",
        "};",
        "export const other = (): number => {",
        "  const twin = (): number => 3;",
        "  return twin();",
        "};",
        "export interface Box { readonly size: number }",
        "export interface Shelf { readonly size: number }",
        "export interface Crate { readonly depth: number }",
        "export const first = (): number => {",
        "  interface Pair { readonly left: number }",
        "  const pair: Pair = { left: 1 };",
        "  return pair.left;",
        "};",
        "export const second = (): number => {",
        "  interface Pair { readonly left: number }",
        "  const pair: Pair = { left: 2 };",
        "  return pair.left;",
        "};",
      ].join("\n"),
    },
    { entries: [MAIN] },
  );
  expect(labels(scan, "doc-link-stale")).toEqual([`${MAIN}:1 Gone`]);
  expect(labels(scan, "doc-link-cross-scope")).toEqual([`${MAIN}:1 twin`, `${MAIN}:1 depth`, `${MAIN}:1 left`, `${MAIN}:1 size`]);
});
