// Every scan's row key names its row without a line, an offset or an ordinal: inserted lines, reordered declarations,
// members and union options, and an added sibling leave each scan's keys as they were, so a review verdict stays on
// its row. The added sibling's own rows are the positive control that the second tree was scanned.

import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { BUCKETS, paramsGraph, scanGraph, shapesGraph, unionsGraph } from "../../../tooling/src/unwired/index.ts";
import { graphTree } from "./_planted.ts";

const MODEL = "packages/a/src/model.ts";
const ROW = "packages/a/src/row.ts";
const OUTCOME_A = '{ kind: "a"; at: string }';
const OUTCOME_B = '{ kind: "b"; at: number }';
const ADDED_OPTION = '{ kind: "c"; at: boolean }';
const ADDED_SIBLING = "Extra";

const declarations = {
  outcome: (options: readonly string[]): string => `export type Outcome = ${options.join(" | ")};\nexport const outcome: Outcome = { kind: "a", at: "x" };`,
  note: (members: readonly string[]): string => `export interface Note {\n${members.join("\n")}\n}\nexport const note: Note = { text: "n", spare: "s" };`,
  greet: 'export function greet(name: string, prefix?: string): string {\n  return (prefix ?? "") + name;\n}\nexport const greeting = greet("x");',
  modes: 'export const MODES = ["on", "off"] as const;\nexport const mode: (typeof MODES)[number] = "on";',
  view: "export interface TurnView {\n  id: string;\n  label: string;\n}",
};
const NOTE_MEMBERS = ["  readonly text: string;", "  readonly spare: string;"];

const BEFORE = {
  [MODEL]: [declarations.outcome([OUTCOME_A, OUTCOME_B]), declarations.note(NOTE_MEMBERS), declarations.greet, declarations.modes, declarations.view].join(
    "\n",
  ),
  [ROW]: "export interface TurnRow {\n  id: string;\n  label: string;\n}",
};
// Blank lines and a comment above everything, the declarations in another order, the options and members reversed,
// and a new option and a new sibling declaration.
const AFTER = {
  [MODEL]: [
    "\n\n// The planted model, moved down.\n",
    declarations.view,
    declarations.modes,
    declarations.note(NOTE_MEMBERS.toReversed()),
    `export interface ${ADDED_SIBLING} {\n  readonly x: string;\n}\nexport const extra: ${ADDED_SIBLING} = { x: "x" };`,
    declarations.greet,
    declarations.outcome([ADDED_OPTION, OUTCOME_B, OUTCOME_A]),
  ].join("\n"),
  [ROW]: "\n\nexport interface TurnRow {\n  label: string;\n  id: string;\n}",
};

const quiet = (): undefined => undefined;

// Each scan's row keys over one planted tree.
async function rowKeys(root: string): Promise<Readonly<Record<string, readonly string[]>>> {
  const graph = await scanGraph(root, quiet);
  const { unwired, judged, deliberate, validated, acknowledged, observed } = graph.members;
  const params = await paramsGraph({ root, ledger: [] }, quiet);
  const shapes = await shapesGraph({ root, ledger: [] }, quiet);
  const unions = await unionsGraph(root, { ledger: [] }, quiet);
  const sorted = (keys: readonly string[]): readonly string[] => [...new Set(keys)].toSorted();
  return {
    members: sorted([...unwired, ...judged, ...deliberate, ...validated, ...acknowledged, ...observed].map(({ key }) => key)),
    graph: sorted(BUCKETS.flatMap((bucket) => graph.analysis[bucket].map(({ row }) => row))),
    params: sorted(params.unwired.map(({ key }) => key)),
    shapes: sorted(shapes.unwired.map(({ key }) => key)),
    unions: sorted([...unions.unwired, ...unions.parsed].map(({ key }) => key)),
  };
}

const ADDED = /Extra|kind=c|\bextra\b/u;

test("inserted lines, reordered declarations, members and options, and an added sibling leave every scan's keys", { timeout: 600_000 }, async ({
  plantedTree,
}) => {
  const before = await rowKeys(await plantedTree(graphTree(BEFORE)));
  const after = await rowKeys(await plantedTree(graphTree(AFTER)));
  // every scan reports a row in the first tree, so an empty key set cannot pass as unchanged
  expect(nonEmpty(Object.entries(before)).filter(([, keys]) => keys.length === 0)).toEqual([]);
  expect(before["members"]).toEqual(expect.arrayContaining([`${MODEL}:Outcome[kind=b].at`, `${MODEL}:Note.spare`]));
  const kept = Object.fromEntries(Object.entries(after).map(([scan, keys]) => [scan, keys.filter((key) => !ADDED.test(key))]));
  expect(kept).toEqual(before);
  expect(after["members"]).toEqual(expect.arrayContaining([`${MODEL}:Outcome[kind=c].at`]));
});

// A union option's tag reads only the option itself, so an added sibling, one sharing a literal or one without the
// discriminant, leaves every existing option's keys. Each case is a union before and after one sibling is added.
const SIBLINGS: Readonly<Record<string, readonly [string, string]>> = {
  "a sibling that shares a literal": [
    'export type U = { a: string; x: "1" } | { b: string };\nexport const u: U = { a: "s", x: "1" };',
    'export type U = { a: string; x: "1" } | { b: string } | { c: string; x: "1" };\nexport const u: U = { a: "s", x: "1" };',
  ],
  "a sibling without the discriminant": [
    'export type V = { kind: "a"; s: "p"; v: string } | { kind: "b"; s: "q"; w: string };\nexport const v: V = { kind: "a", s: "p", v: "x" };',
    'export type V = { kind: "a"; s: "p"; v: string } | { kind: "b"; s: "q"; w: string } | { s: "r"; z: string };\nexport const v: V = { kind: "a", s: "p", v: "x" };',
  ],
};

test.for(Object.entries(SIBLINGS))("%s leaves the existing options' keys", { timeout: 300_000 }, async ([, [before, after]], { plantedTree }) => {
  const keysOf = async (source: string): Promise<readonly string[]> => {
    const { unwired, judged, deliberate, validated, acknowledged, observed } = (await scanGraph(await plantedTree(graphTree({ [MODEL]: source })), quiet))
      .members;
    return [...new Set([...unwired, ...judged, ...deliberate, ...validated, ...acknowledged, ...observed].map(({ key }) => key))].toSorted();
  };
  const first = await keysOf(before);
  expect(first.length).toBeGreaterThan(0);
  const second = await keysOf(after);
  expect(nonEmpty(first).filter((key) => !second.includes(key))).toEqual([]);
  expect(second.length).toBeGreaterThan(first.length);
});
