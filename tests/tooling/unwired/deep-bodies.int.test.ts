// A real function body can nest deeper than Node's call stack: a long `a + b + …` chain is a binary expression whose
// left side holds the rest of the chain, one level per term. Every walk over the program's tree, the shared helpers' and
// the graph build's own, walks it on an explicit stack, so such a body is read like any other.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { isFunctionDeclaration } from "@typescript/native/ast";
import { eachDescendant, NativeWorld, returnsOf } from "../../../tooling/src/unwired/engine/native.ts";
import { GRAPH_SOURCE, graphScan, LIB, labelsIn, WORLD } from "./_planted.ts";

// Far past the depth Node's default stack walks recursively, at several frames per level.
const TERMS = 10_000;
const FILE = `${GRAPH_SOURCE}/deep.ts`;
const DEEP_BODY = [
  "export interface Parts { readonly a: number; readonly spare: number }",
  `export function sum(parts: Parts): number {\n  return ${Array.from({ length: TERMS }, () => "parts.a").join(" + ")};\n}`,
].join("\n");

test("a function body nested deeper than the call stack walks in the shared helpers", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree({ [WORLD]: plantedTsconfig({ lib: LIB }), [FILE]: DEEP_BODY });
  using world = NativeWorld.open(root, WORLD);
  const file = world.files.find((source) => world.siteOf(source).file === FILE);
  const fn = file?.statements.find(isFunctionDeclaration);
  if (file === undefined || fn === undefined) {
    throw new Error("the planted deep function is missing");
  }
  let nodes = 0;
  eachDescendant([file], () => {
    nodes += 1;
  });
  expect({ returns: returnsOf(fn).length, walked: nodes > 2 * TERMS }).toEqual({ returns: 1, walked: true });
});

test("a function body nested deeper than the call stack walks in the graph build", { timeout: 300_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, { [FILE]: DEEP_BODY });
  // the control: the build read the deep body's reads, so only the member it never reads stays
  expect(labelsIn(scan, "member-untouched", FILE)).toEqual(["Parts.spare"]);
});
