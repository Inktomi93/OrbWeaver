// Each lens's compiler requests over the lens tree with its product package copied eight times: a lens settles its
// asks in a round per recursion depth across every file, so its requests do not grow with the copies. A walker that
// asks once per node or per file, a `batch([one])` inside a recursion, multiplies them and fails its bound. Lower a
// bound when a lens gets cheaper; never raise one to pass.
import { join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import type { LensName } from "../../../tooling/src/unwired/index.ts";
import type { LensBound } from "./_lens-cost.ts";
import {
  buildRequests,
  domRounds,
  hookedLensTree,
  lensCosts,
  passCounts,
  passesTree,
  passRounds,
  requestsOverBound,
  scaledLensTree,
  settledTree,
} from "./_lens-cost.ts";
import { GRAPH_SOURCE, graphTree, libraryModule } from "./_planted.ts";

const COPIES = 8;

// What each lens asks over the scaled tree, every lens on one build: its requests and the steps it asked in. A lens
// stepped beside the others counts its own share of the shared rounds, so a lens that asks a round per node grows its
// own steps however the rounds are shared. A result two lenses share is made once, under the first lens to ask: `scan`
// carries the member scan `fields` and `graph` read, and `unions` the tuple reading `codes` reads.
const BOUNDS: Readonly<Record<LensName, LensBound>> = {
  scan: { requests: 8, steps: 8 },
  fields: { requests: 0, steps: 0 },
  graph: { requests: 0, steps: 0 },
  params: { requests: 7, steps: 7 },
  unions: { requests: 4, steps: 4 },
  shapes: { requests: 10, steps: 10 },
  procedures: { requests: 10, steps: 10 },
  columns: { requests: 0, steps: 0 },
  codes: { requests: 6, steps: 6 },
  css: { requests: 0, steps: 0 },
  // the selector-sink pass names the member of each call that hands text: two rounds, the same at one copy and at eight
  dom: { requests: 3, steps: 3 },
  "optional-pairs": { requests: 7, steps: 7 },
  "brand-flow": { requests: 22, steps: 22 },
};

// The rounds of the whole lens phase: the lenses that step together share rounds, so it stays near the longest lens
// rather than the sum of them.
const LENSES_ROUNDS = 25;

test("no lens's compiler requests grow with the tree", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const costs = await lensCosts(await plantedTree(scaledLensTree(COPIES)), join(scratch, "profile"));
  expect(costs.lensesStats.requests).toBeGreaterThan(0);
  expect(requestsOverBound(costs, BOUNDS)).toEqual([]);
  expect(costs.lensesStats.rounds).toBeLessThanOrEqual(LENSES_ROUNDS);
});

// Each lens carries the compiler time and the source-file fetches of the rounds it asked in, so a lens that fetches the
// tree over again is named by its own cost: no node the lens phase fetched goes uncounted under some lens.
test("every node the lens phase fetches is counted under a lens that asked for it", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const costs = await lensCosts(await plantedTree(scaledLensTree(COPIES)), join(scratch, "profile"));
  const counted = Object.values(costs.lensStats).reduce((sum, cost) => sum + cost.nodesFetched, 0);
  expect(costs.lensesStats.nodesFetched).toBeGreaterThan(0);
  expect(counted).toBeGreaterThanOrEqual(costs.lensesStats.nodesFetched);
});

// The dom lens's selector-sink pass names the member of each call that hands text, in rounds of their own: the same at
// one copy as at many.
test("the dom lens asks the same requests at one copy as at many", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const one = await lensCosts(await plantedTree(scaledLensTree(1)), join(scratch, "one"));
  const many = await lensCosts(await plantedTree(scaledLensTree(COPIES)), join(scratch, "many"));
  expect(one.lensStats.dom?.requests).toBeGreaterThan(0);
  expect(many.lensStats.dom?.requests).toBe(one.lensStats.dom?.requests);
});

// The build runs each walk pass over every file in one batch, a round per hop of the pass's deepest chain, so a tree of
// many copies asks no more rounds than one of few. A pass that settles one file at a time grows its rounds with the files.
const FEW = 2;
const MANY = 40;

// The passes that ask the compiler nothing on any tree: collecting sites and linking bindings and file edges read syntax,
// and a door read resolves declarations of ours off the sources the session already holds.
const COMPILER_FREE = new Set(["collectSites", "names.doorReads", "bindings", "fileEdges"]);

test("every walk pass asks across the whole tree: its rounds do not grow with the files", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const few = await passRounds(await plantedTree(passesTree(FEW)), join(scratch, "few"));
  const many = await passRounds(await plantedTree(passesTree(MANY)), join(scratch, "many"));
  // a pass that asked nothing would hold its rounds flat however it asked
  expect(nonEmpty([...few]).filter(([pass, rounds]) => rounds === 0 && !COMPILER_FREE.has(pass))).toStrictEqual([]);
  expect([...COMPILER_FREE].filter((pass) => few.has(pass))).toStrictEqual([...COMPILER_FREE]);
  expect(Object.fromEntries(many)).toStrictEqual(Object.fromEntries(few));
});

test("the graph build's compiler requests do not grow with the files", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const few = await buildRequests(await plantedTree(scaledLensTree(FEW)), join(scratch, "few"));
  const many = await buildRequests(await plantedTree(scaledLensTree(MANY)), join(scratch, "many"));
  expect(few).toBeGreaterThan(0);
  expect(many).toBeLessThanOrEqual(few);
});

// A clique of wrappers that each index a key list and hand it to every other: each wrapper's callers are every other
// wrapper, so the walk over a parameter's callers meets every cycle among them. The keys walk keeps one answer per
// strongly connected set of wrappers, so its asks grow with the wrappers and their calls, never with the paths through
// them.
const cliqueTree = (size: number): Record<string, string> => {
  const names = Array.from({ length: size }, (_, at) => `wrap${String(at)}`);
  const wrapper = (name: string): string =>
    [
      `export const ${name} = <T,>(opts: Opts<T>): void => {`,
      '  new MiniSearch<T>({ idField: "id", fields: opts.fields as string[] }).addAll(opts.items);',
      "  if (opts.depth > 0) {",
      ...names.filter((other) => other !== name).map((other) => `    ${other}({ items: opts.items, fields: opts.fields, depth: opts.depth - 1 });`),
      "  }",
      "};",
    ].join("\n");
  return graphTree({
    ...libraryModule(
      [
        "export interface Options<T = unknown> { readonly fields: string[]; readonly idField?: string }",
        "export default class MiniSearch<T = unknown> { constructor(options: Options<T>); addAll(documents: readonly T[]): void }",
      ],
      "minisearch",
    ),
    [`${GRAPH_SOURCE}/clique.ts`]: [
      'import MiniSearch from "minisearch";',
      "export interface Row { readonly id: string; readonly alpha: string; readonly spare: string }",
      'const ROWS: readonly Row[] = [{ id: "r", alpha: "a", spare: "s" }];',
      "interface Opts<T> { readonly items: readonly T[]; readonly fields: readonly (keyof T & string)[]; readonly depth: number }",
      ...names.map(wrapper),
      `export const start = (): void => ${names[0] ?? "wrap0"}({ items: ROWS, fields: ["alpha"], depth: 1 });`,
    ].join("\n"),
  });
};

test("the keys walk over a clique of wrappers handing each other a key list grows with the calls, not the paths", { timeout: 300_000 }, async ({
  plantedTree,
  scratch,
}) => {
  const keysAt = async (size: number): Promise<number> => {
    const counts = await passCounts(await plantedTree(cliqueTree(size)), join(scratch, String(size)));
    return counts.get("keys.file")?.memoHits ?? 0;
  };
  const small = await keysAt(4);
  const large = await keysAt(8);
  expect(small).toBeGreaterThan(0);
  expect(large, `small=${String(small)} large=${String(large)}`).toBeLessThanOrEqual(small * 2.5);
});

// One slot type of many optional members handed many values, each value a type of its own that fills one member. A
// pair's member match asks after the slot's members it needs, never once per slot member for every value, so the link
// walk's asks grow with the values and the members, not with their product.
const wideSlotTree = (size: number): Record<string, string> =>
  graphTree({
    [`${GRAPH_SOURCE}/wide.ts`]: [
      `export interface Wide { ${Array.from({ length: size }, (_, at) => `readonly m${String(at)}?: string;`).join(" ")} }`,
      "export function take(slot: Wide): number { return Object.keys(slot).length; }",
      ...Array.from({ length: size }, (_, at) => [
        `const value${String(at)} = { m${String(at)}: "a", k${String(at)}: ${String(at)} };`,
        `export const took${String(at)} = take(value${String(at)});`,
      ]).flat(),
    ].join("\n"),
  });

test("one wide slot type handed many values asks with the values and members, not their product", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const asksAt = async (size: number): Promise<number> => {
    const counts = await passCounts(await plantedTree(wideSlotTree(size)), join(scratch, String(size)));
    const files = counts.get("flows.files");
    return (files?.sent ?? 0) + (files?.memoHits ?? 0);
  };
  const small = await asksAt(16);
  const large = await asksAt(32);
  expect(small).toBeGreaterThan(0);
  expect(large, `small=${String(small)} large=${String(large)}`).toBeLessThanOrEqual(small * 2.5);
});

// The dom scan asks its held names, test ids and filters in pages, and the held walk asks through each page, so each
// page takes at most the rounds of the deepest hook chain: a tree of many hooked copies takes more pages, never more
// rounds a page.
test("the dom scan's held-name asks take the rounds of the deepest chain a page, not of the files", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const few = await domRounds(await plantedTree(hookedLensTree(FEW)), join(scratch, "few"));
  const many = await domRounds(await plantedTree(hookedLensTree(MANY)), join(scratch, "many"));
  expect(few.rounds).toBeGreaterThan(0);
  expect(many.pages).toBeGreaterThan(few.pages);
  expect(many.rounds).toBeLessThanOrEqual(many.pages * few.rounds);
});

// The fixpoint settles every copy's script reads and pushed-element links together, a round per hop of the longest
// chain, so its steps take the rounds of one copy however many copies ask.
test("the fixpoint's asks take the rounds of one copy, not of the copies", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const fixpoint = async (copies: number): Promise<Record<string, number>> =>
    Object.fromEntries(
      [...(await passRounds(await plantedTree(settledTree(copies)), join(scratch, String(copies))))].filter(([pass]) => pass.startsWith("fixpoint.")),
    );
  const few = await fixpoint(FEW);
  const many = await fixpoint(MANY);
  expect(few["fixpoint.keys"]).toBeGreaterThan(0);
  expect(few["fixpoint.flows"]).toBeGreaterThan(0);
  expect(many).toStrictEqual(few);
});

// One file holding many sites of one kind: a pass that walks a file's sites in turn grows its rounds with the biggest
// file, though it settles every file together. Each hand-off below escapes through a library's own inferred slot, and
// each class dispatches through its heritage.
const crowdedTree = (items: number): Record<string, string> =>
  graphTree({
    ...libraryModule(["export declare function keep<T>(value: T): T;"]),
    [`${GRAPH_SOURCE}/crowded.ts`]: [
      'import { keep } from "lib";',
      "export interface Inner { readonly a: string; readonly deep: { readonly b: number } }",
      "export class Base { speak(): string { return 'b'; } }",
      ...Array.from({ length: items }, (_, at) => [
        `const inner${String(at)}: Inner = { a: "a", deep: { b: ${String(at)} } };`,
        `export const kept${String(at)} = keep({ inner: inner${String(at)} });`,
        `export class Child${String(at)} extends Base { override speak(): string { return "c"; } }`,
      ]).flat(),
    ].join("\n"),
  });

test("a pass asks a file's sites together: its rounds do not grow with the sites in one file", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const roundsAt = async (items: number): Promise<ReadonlyMap<string, number>> =>
    await passRounds(await plantedTree(crowdedTree(items)), join(scratch, String(items)));
  const few = await roundsAt(FEW);
  const many = await roundsAt(MANY);
  expect(nonEmpty([...few]).filter(([pass, rounds]) => (pass === "flows.files" || pass === "classFacts") && rounds > 0)).toHaveLength(2);
  expect(Object.fromEntries(many)).toStrictEqual(Object.fromEntries(few));
});
