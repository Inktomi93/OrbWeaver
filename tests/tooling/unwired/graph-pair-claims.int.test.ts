// A slot and value pair is walked once for every file that hands it on (flows.ts `Flows`), so a file that reaches the
// pair first cannot hide the roles or the sites another file gives it, whether or not the two files are of one kind.

import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { FRESH_BUILD, readDump } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphTree, lensRun, libraryModule } from "./_planted.ts";

const NOTE = `${GRAPH_SOURCE}/note.ts`;
const SENDER = `${GRAPH_SOURCE}/send.ts`;
const SECOND_SENDER = `${GRAPH_SOURCE}/send-again.ts`;
// a package-root module product source imports: product code, but its reads are the build's, not the product's
const ROOT_MODULE = "packages/a/owner.ts";

const SEND = "export declare function send(body: { readonly title: string }): void;";
const NOTE_SOURCE = 'export interface Note { readonly title: string }\nexport const note: Note = { title: "t" };';

const TREE = graphTree({
  ...libraryModule([SEND]),
  [NOTE]: NOTE_SOURCE,
  [ROOT_MODULE]: 'import { send } from "lib";\nimport { note } from "./src/note.ts";\nsend(note);\nexport const sent = true;',
  // the sender imports the root module, so the program holds the root module first and it reaches the pair first
  [SENDER]: 'import { send } from "lib";\nimport { sent } from "../owner.ts";\nimport { note } from "./note.ts";\nsend(note);\nexport const both = sent;',
});

// two product files hand the same Note to the same library slot
const SAME_KIND_TREE = graphTree({
  ...libraryModule([SEND]),
  [NOTE]: NOTE_SOURCE,
  [SENDER]: 'import { send } from "lib";\nimport { note } from "./note.ts";\nsend(note);',
  [SECOND_SENDER]: 'import { send } from "lib";\nimport { note } from "./note.ts";\nsend(note);',
});

const readFiles = async (root: string): Promise<readonly string[]> => {
  const scan = await lensRun("graph", root, { options: { ...FRESH_BUILD, why: [{ kind: "member", owner: "Note", name: "title" }] } });
  return scan.session.why.filter(({ role }) => role === "read").map(({ site }) => site.slice(0, site.lastIndexOf(":")));
};

// The library's slot declares nothing of ours, so handing a Note in reads its title where it is handed: the root
// module's read and the sender's are two classes of read, and each is recorded.
test("a pair a root module hands on first still gives the product source its own read", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(await readFiles(await plantedTree(TREE))).toEqual([ROOT_MODULE, SENDER]);
});

test("a pair two product files hand on keeps each file's read site", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(await readFiles(await plantedTree(SAME_KIND_TREE))).toEqual([SECOND_SENDER, SENDER]);
});

// Two files hand the same Wide into a Narrow, whose member pair below is shared by both files' links. One file narrows
// through a type predicate, which makes the pair the parameter's own (no flow, a check instead); the other assigns,
// which flows Inner.title into Slot.title, read by readTitle. Each file keeps its own rows whichever file the program
// holds first.
const DEEP = `${GRAPH_SOURCE}/deep.ts`;
const NARROWING = `${GRAPH_SOURCE}/narrowing.ts`;
const ASSIGNING = `${GRAPH_SOURCE}/assigning.ts`;
const DEEP_SOURCE = [
  "export interface Inner { readonly title: string }",
  "export interface Wide { readonly inner: Inner }",
  "export interface Slot { readonly title: string }",
  "export interface Narrow { readonly inner: Slot }",
  'export const wide: Wide = { inner: { title: "t" } };',
  "export const readTitle = (slot: Slot): string => slot.title;",
].join("\n");
const NARROWING_SOURCE = 'import type { Narrow, Wide } from "./deep.ts";\nexport const isNarrow = (value: Wide): value is Narrow => value.inner !== undefined;';
const ASSIGNING_SOURCE = 'import type { Narrow } from "./deep.ts";\nimport { wide } from "./deep.ts";\nexport const narrow: Narrow = wide;';

// What the dump must hold to be read back: no site filter, every production member's sites.
const KEPT = { siteFiles: [], memberSites: true, declaringHomes: [] };

// The member pairs the link made between the planted declarations: each flow and each narrowed check.
const NARROWED = ["check Narrow.inner <- Wide.inner", "check Slot.title <- Inner.title"];
const ASSIGNED = ["flow Narrow.inner <- Wide.inner", "flow Slot.title <- Inner.title"];
const linked = async (root: string): Promise<readonly string[]> => {
  const dump = join(root, "graph.dump");
  await lensRun("graph", root, { options: { ...FRESH_BUILD, dump } });
  const { facts } = readDump(dump, KEPT).graph;
  // the declarations by plain key, so a holder of any key kind is looked up the same way
  const decls = new Map<string, { readonly name: string; readonly holder: string }>(facts.decls);
  const ours = (key: string): string => {
    const info = decls.get(key);
    const holder = info === undefined ? undefined : decls.get(info.holder);
    return `${holder?.name ?? "?"}.${info?.name ?? key}`;
  };
  return [
    ...[...facts.flows].flatMap(([slot, values]) => [...values].map((value) => `flow ${ours(slot)} <- ${ours(value)}`)),
    ...facts.checks.map(([slot, value]) => `check ${ours(slot)} <- ${ours(value)}`),
  ].toSorted();
};

test("a narrowing file and an assigning file of one pair each keep their own rows, in either order", { timeout: 120_000 }, async ({ plantedTree }) => {
  const alone = (file: string, text: string): Promise<string> => plantedTree(graphTree({ [DEEP]: DEEP_SOURCE, [file]: text }));
  expect([
    await linked(await alone(NARROWING, NARROWING_SOURCE)),
    await linked(await alone(ASSIGNING, ASSIGNING_SOURCE)),
    await linked(await plantedTree(graphTree({ [DEEP]: DEEP_SOURCE, [NARROWING]: NARROWING_SOURCE, [ASSIGNING]: ASSIGNING_SOURCE }))),
    await linked(await plantedTree(graphTree({ [DEEP]: DEEP_SOURCE, [ASSIGNING]: NARROWING_SOURCE, [NARROWING]: ASSIGNING_SOURCE }))),
  ]).toEqual([NARROWED, ASSIGNED, [...NARROWED, ...ASSIGNED], [...NARROWED, ...ASSIGNED]]);
});
