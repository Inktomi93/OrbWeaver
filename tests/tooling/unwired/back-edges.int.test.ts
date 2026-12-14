// The back-edge census in `pnpm unwired all --lenses=shapes` (tooling/src/unwired/scans/shapes/back-edges.ts header): each ruled scope's
// import edges up its order, what each carries, and where the carried declarations move. Each planted edge is the
// control for one rule.
import { expect, test } from "@orb/testkit/tooling";
import { EXACT_LIMIT } from "../../../tooling/src/unwired/scans/shapes/back-edges.ts";

import { graphTree, lensReport } from "./_planted.ts";

const CONTRACTS = "packages/contracts/src";
const ENTRY = "packages/server/src/entry";
const DATA = "packages/client/src/data";

// A ring one unit larger than the exact limit: each file imports the next, the last the first.
const RING = Array.from({ length: EXACT_LIMIT + 1 }, (_, at) => `r${String(at).padStart(2, "0")}`);
const ring = Object.fromEntries(
  RING.map((unit, at) => {
    const next = RING[(at + 1) % RING.length] ?? "";
    return [`${DATA}/${unit}.ts`, `import { ${next} } from "./${next}.ts";\nexport const ${unit} = (): unknown => ${next};`];
  }),
);

// Four inference files whose least-carry order carries 4 names up, where placing the unit that carries least each step
// carries 5: the exact order and the greedy one disagree.
const INFERENCE = "packages/contracts/src/inference";
const crossed = {
  [`${INFERENCE}/a.ts`]:
    'import { c_a0, c_a1, c_a2 } from "./c.ts";\nexport const a_b0 = 1;\nexport const a_b1 = 1;\nexport const a_b2 = 1;\nexport const a_c0 = 1;\nexport const a_c1 = 1;\nexport const a_c2 = 1;\nexport const a_d0 = 1;\nexport const use_a = [c_a0, c_a1, c_a2];',
  [`${INFERENCE}/b.ts`]:
    'import { a_b0, a_b1, a_b2 } from "./a.ts";\nimport { c_b0 } from "./c.ts";\nexport const b_c0 = 1;\nexport const b_c1 = 1;\nexport const b_c2 = 1;\nexport const use_b = [a_b0, a_b1, a_b2, c_b0];',
  [`${INFERENCE}/c.ts`]:
    'import { a_c0, a_c1, a_c2 } from "./a.ts";\nimport { b_c0, b_c1, b_c2 } from "./b.ts";\nimport { d_c0, d_c1 } from "./d.ts";\nexport const c_a0 = 1;\nexport const c_a1 = 1;\nexport const c_a2 = 1;\nexport const c_b0 = 1;\nexport const use_c = [a_c0, a_c1, a_c2, b_c0, b_c1, b_c2, d_c0, d_c1];',
  [`${INFERENCE}/d.ts`]: 'import { a_d0 } from "./a.ts";\nexport const d_c0 = 1;\nexport const d_c1 = 1;\nexport const use_d = [a_d0];',
};

const TREE = {
  ...ring,
  ...crossed,
  // one preset thing reached through chat's barrel from identity, below it, and from preset itself: one row, the move
  [`${CONTRACTS}/preset/thing.ts`]: "export type PresetThing = string;",
  [`${CONTRACTS}/identity/use.ts`]: 'import type { PresetThing } from "../chat/index.ts";\nexport type IdUse = PresetThing;',
  [`${CONTRACTS}/preset/use.ts`]: 'import type { PresetThing } from "../chat/index.ts";\nexport type PresetUse = PresetThing;',
  // contracts: chat re-exports a thing of its own and one identity declares
  [`${CONTRACTS}/identity/id.ts`]: "export type IdThing = string;",
  [`${CONTRACTS}/chat/thing.ts`]: "export type ChatThing = number;",
  [`${CONTRACTS}/chat/index.ts`]:
    'export { ChatThing } from "./thing.ts";\nexport { IdThing } from "../identity/id.ts";\nexport { PresetThing } from "../preset/thing.ts";',
  // inference sits below chat: the thing moves down into inference, and the identity name is imported from its own file
  [`${CONTRACTS}/inference/reads.ts`]: ['import type { ChatThing, IdThing } from "../chat/index.ts";', "export type Read = ChatThing | IdThing;"].join("\n"),
  // rpg and buddy share the features band, both below plugin: two importers tied at the bottom need a ruling
  [`${CONTRACTS}/plugin/index.ts`]: "export type Plugged = boolean;\nexport const PLUGIN_TAG = 'p';",
  [`${CONTRACTS}/rpg/play.ts`]: [
    'import type { Plugged } from "../plugin/index.ts";',
    'import type { Pet } from "../buddy/pet.ts";',
    "export type Play = Plugged | Pet;",
  ].join("\n"),
  // a whole-module import carries no one declaration
  [`${CONTRACTS}/buddy/pet.ts`]: [
    'import type { Plugged } from "../plugin/index.ts";',
    'import * as plugin from "../plugin/index.ts";',
    "export type Pet = Plugged;",
    "export const tag = plugin.PLUGIN_TAG;",
  ].join("\n"),
  // an area named for no server domain is unranked
  [`${CONTRACTS}/glossary/words.ts`]: 'import type { Play } from "../rpg/play.ts";\nexport type Word = Play;',
  // entry: http is built by compose, so http importing compose is up; index.ts has no place in the order
  [`${ENTRY}/compose/root.ts`]: 'import { route } from "../http/routes.ts";\nexport const buildRoot = (): string => route;',
  [`${ENTRY}/http/routes.ts`]: 'import { buildRoot } from "../compose/root.ts";\nexport const route = "/";\nexport const built = (): string => buildRoot();',
  [`${ENTRY}/boot/start.ts`]: 'import { buildRoot } from "../compose/root.ts";\nexport const start = buildRoot;',
  [`${ENTRY}/index.ts`]: 'import { start } from "./boot/start.ts";\nexport const run = start;',
  // client data: a three-unit cycle with no ruled order; the cheapest edge to reverse carries one name
  [`${DATA}/a.ts`]: 'import { b1, b2, b3 } from "./b.ts";\nexport const a1 = b1 + b2 + b3;',
  [`${DATA}/b.ts`]: 'import { c1, c2 } from "./c.ts";\nexport const b1 = c1;\nexport const b2 = c2;\nexport const b3 = 3;',
  [`${DATA}/c.ts`]: 'import { a1 } from "./a.ts";\nexport const c1 = 1;\nexport const c2 = (): number => a1;',
};

test("each ruled scope's up edges are found, judged against its order and planned down", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree(TREE));
  const report = await lensReport("shapes", root);
  const scope = (items: string): (typeof report.backEdges)[number] => {
    const found = report.backEdges.find((each) => each.items.join() === items);
    if (found === undefined) {
      throw new Error(`no back-edge scope for ${items}`);
    }
    return found;
  };
  const edgeLines = (items: string): readonly string[] =>
    scope(items).edges.map(({ from, to, slope, carried }) => `${from} -> ${to} ${slope} [${carried.map(({ name }) => name).join(",")}]`);
  const rowLines = (items: string): readonly string[] =>
    scope(items).rows.map(({ row, to, blockedBy, options }) => `${row} ${to ?? blockedBy ?? ""}${options.length > 0 ? ` ${options.join(" | ")}` : ""}`);

  expect(edgeLines("5169,5170")).toEqual([
    "buddy -> plugin up [*,Plugged]",
    "glossary -> rpg unranked [Play]",
    "identity -> chat up [PresetThing]",
    "inference -> chat up [ChatThing,IdThing]",
    "preset -> chat up [PresetThing]",
    "rpg -> buddy same-rank [Pet]",
    "rpg -> plugin up [Plugged]",
  ]);
  expect(rowLines("5169,5170")).toEqual([
    `${CONTRACTS}/chat/thing.ts:ChatThing ${CONTRACTS}/inference/thing.ts`,
    `${CONTRACTS}/identity/id.ts:IdThing reimport ${CONTRACTS}/inference/reads.ts`,
    `${CONTRACTS}/plugin/index.ts:* whole-module ${CONTRACTS}/buddy/pet.ts`,
    `${CONTRACTS}/plugin/index.ts:Plugged shared-down buddy | rpg`,
    // preset's own reimport advice folds into the move to identity: one row for the declaration
    `${CONTRACTS}/preset/thing.ts:PresetThing ${CONTRACTS}/identity/thing.ts`,
  ]);
  expect(edgeLines("5164")).toEqual(["http -> compose up [buildRoot]", "index.ts -> boot unranked [start]"]);
  expect(scope("5164").plan.moves).toEqual([{ row: `${ENTRY}/compose/root.ts:buildRoot`, to: `${ENTRY}/http/root.ts` }]);
  // the order that reverses the one-name edge: c below b below a
  expect(scope("5162").sets[0]).toEqual(["c.ts", "b.ts", "a.ts"]);
  // the ring is ordered greedily, and breaking it carries one name up
  expect(scope("5162").greedySets).toBe(1);
  expect(scope("5162").plan.greedyOrder).toBe(true);
  expect(scope("5164").plan.greedyOrder).toBe(false);
  expect(scope("5162").sets[1]).toHaveLength(RING.length);
  expect(edgeLines("5162").filter((line) => line.startsWith("r"))).toHaveLength(1);
  expect(edgeLines("5162").filter((line) => !line.startsWith("r"))).toEqual(["c.ts -> a.ts up [a1]"]);
  expect(scope("5162").plan.moves.filter(({ row }) => row.startsWith(`${DATA}/a.ts`))).toEqual([{ row: `${DATA}/a.ts:a1`, to: `${DATA}/c.ts` }]);
  // the exact order carries 4 names up; the greedy one would carry 5
  expect(scope("5163").greedySets).toBe(0);
  expect(
    scope("5163")
      .edges.filter(({ slope }) => slope === "up")
      .reduce((sum, { carried }) => sum + carried.length, 0),
  ).toBe(4);
});

// A ring of exactly the limit, ordered exactly: every edge carries two names but `w05`'s, which carries one, so the
// order breaks the ring there. The break sits away from the set's first and last units, so a subset table that drops
// either end's carry breaks the ring at that end instead. The exact order is pinned.
const LIMIT_RING = Array.from({ length: EXACT_LIMIT }, (_, at) => `w${String(at).padStart(2, "0")}`);
const limitRing = Object.fromEntries(
  LIMIT_RING.map((unit, at) => {
    const next = LIMIT_RING[(at + 1) % LIMIT_RING.length] ?? "";
    const names = at === 5 ? [next] : [next, `${next}b`];
    const own = [unit, `${unit}b`, `${unit}c`].map((name) => `export const ${name} = 1;`).join("\n");
    return [`${DATA}/${unit}.ts`, `import { ${names.join(", ")} } from "./${next}.ts";\n${own}\nexport const use_${unit} = [${names.join(", ")}];`];
  }),
);

test("a set at the exact limit is ordered exactly, breaking its cheapest edge", { timeout: 120_000 }, async ({ plantedTree }) => {
  const report = await lensReport("shapes", await plantedTree(graphTree(limitRing)));
  const scope = report.backEdges.find((each) => each.items.join() === "5162");
  // the ring breaks at its one one-name edge, w05 -> w06, and every other unit sits above the unit it imports
  expect(scope?.greedySets).toBe(0);
  const below = LIMIT_RING.slice(0, 6).toReversed();
  expect(scope?.sets).toEqual([[...below, ...LIMIT_RING.slice(6).toReversed()].map((unit) => `${unit}.ts`)]);
  expect(scope?.edges.map(({ from, to, carried }) => `${from} -> ${to} [${carried.map(({ name }) => name).join(",")}]`)).toEqual(["w05.ts -> w06.ts [w06]"]);
});
