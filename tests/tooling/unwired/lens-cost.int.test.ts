// Each lens's compiler requests over the lens tree with its product package copied eight times: a lens settles its
// asks in a round per recursion depth across every file, so its requests do not grow with the copies. A walker that
// asks once per node or per file, a `batch([one])` inside a recursion, multiplies them and fails its bound. Lower a
// bound when a lens gets cheaper; never raise one to pass.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import type { LensName } from "../../../tooling/src/unwired/index.ts";
import { buildRequests, lensCosts, passRounds, requestsOverBound, scaledLensTree } from "./_lens-cost.ts";

const COPIES = 8;

// The requests each lens sends over the scaled tree, every lens in the `all` order on one build.
const BOUNDS: Readonly<Record<LensName, number>> = {
  scan: 8,
  fields: 0,
  graph: 0,
  params: 8,
  unions: 4,
  shapes: 10,
  procedures: 10,
  columns: 0,
  codes: 6,
  css: 0,
  dom: 0,
  "optional-pairs": 7,
  "brand-flow": 23,
};

test("no lens's compiler requests grow with the tree", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const costs = await lensCosts(await plantedTree(scaledLensTree(COPIES)), join(scratch, "profile"));
  expect(requestsOverBound(costs, BOUNDS)).toEqual([]);
});

// The build walks every file's passes together, a round per hop of each pass's deepest chain, so a tree many walk
// chunks wide asks no more rounds than one chunk's worth of the same files. A pass that settles one file at a time
// grows its rounds with the files.
const FEW = 2;
const MANY = 40;

// The rounds of each pass `chosen` keeps, over the few-copy tree and the many-copy one.
async function roundsAtTwoSizes(
  plantedTree: (tree: Record<string, string>) => Promise<string>,
  scratch: string,
  chosen: (pass: string) => boolean,
): Promise<{ readonly few: ReadonlyMap<string, number>; readonly many: ReadonlyMap<string, number> }> {
  const kept = (rounds: ReadonlyMap<string, number>): ReadonlyMap<string, number> => new Map([...rounds].filter(([pass]) => chosen(pass)));
  return {
    few: kept(await passRounds(await plantedTree(scaledLensTree(FEW)), join(scratch, "few"))),
    many: kept(await passRounds(await plantedTree(scaledLensTree(MANY)), join(scratch, "many"))),
  };
}

test("the name passes ask across the whole tree: their rounds do not grow with the files", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const { few, many } = await roundsAtTwoSizes(plantedTree, scratch, (pass) => pass.startsWith("names."));
  // the tree has name sites every sub-pass asks about, so a pass that asks nothing proves nothing
  expect([...few.values()].some((rounds) => rounds > 0)).toBe(true);
  expect(Object.fromEntries(many)).toStrictEqual(Object.fromEntries(few));
});

test("the graph build's compiler requests do not grow with the files", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const few = await buildRequests(await plantedTree(scaledLensTree(FEW)), join(scratch, "few"));
  const many = await buildRequests(await plantedTree(scaledLensTree(MANY)), join(scratch, "many"));
  expect(many).toBeLessThanOrEqual(few);
});
