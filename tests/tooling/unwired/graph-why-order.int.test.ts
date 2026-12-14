// The build walks files in chunks, each pass over a whole chunk before the next pass, so the order it records roles in
// depends on where the chunk boundaries fall. What a run reports must not: neither the why record nor the role sites a
// member keeps, and the two sort their sites the same way.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { readDump } from "../../../tooling/src/unwired/engine/dump.ts";
import { FRESH_BUILD } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphTree, lensRun } from "./_planted.ts";

const NOTE = `${GRAPH_SOURCE}/note.ts`;
const WRITER = `${GRAPH_SOURCE}/a-write.ts`;
const READER = `${GRAPH_SOURCE}/z-read.ts`;
// Enough files between the writer and the reader in the program's order that no chunk holds both.
const PADDING = 160;
const TITLE = { kind: "member", owner: "Note", name: "title" } as const;

const FILES: Readonly<Record<string, string>> = {
  [NOTE]: "export interface Note { readonly title: string }\nexport const save = (note: Note): Note => note;",
  [WRITER]: 'import { save } from "./note.ts";\nexport const saved = save({ title: "t" });',
  [READER]: 'import type { Note } from "./note.ts";\nexport const titleOf = (note: Note): string => note.title;',
};

const padded = (): Record<string, string> =>
  Object.fromEntries(
    Array.from({ length: PADDING }, (_, at) => [`${GRAPH_SOURCE}/b-pad-${String(at).padStart(3, "0")}.ts`, `export const pad${String(at)} = ${String(at)};`]),
  );

type Placed = readonly (readonly [string, string])[];

// The why record's roles and the role sites `Note.title` keeps, each as role and file, from a run that dumps its graph.
async function recorded(
  plantedTree: (tree: Record<string, string>) => Promise<string>,
  files: Readonly<Record<string, string>>,
): Promise<{ why: Placed; sites: Placed }> {
  const root = await plantedTree(graphTree(files));
  const dump = join(root, "graph.dump");
  const scan = await lensRun("graph", root, { options: { ...FRESH_BUILD, why: [TITLE], dump } });
  const { facts } = readDump(dump, { siteFiles: [], memberSites: false, declaringHomes: [] }).graph;
  const [title] = [...facts.decls].filter(([, info]) => info.file === NOTE && info.name === TITLE.name).map(([key]) => key);
  return {
    why: scan.session.why.map(({ role, site }) => [role, site.slice(0, site.lastIndexOf(":"))] as const),
    sites: (title === undefined ? [] : (facts.roleSites.get(title) ?? [])).map(({ role, file }) => [role, file] as const),
  };
}

// The writer's flow pass and the reader's name pass record in one chunk name-pass first, and across two chunks writer
// first: the why record and the role sites come out the same either way.
test("why and the role sites report one order whichever chunk the writer and the reader share", { timeout: 300_000 }, async ({ plantedTree }) => {
  const together = await recorded(plantedTree, FILES);
  expect(await recorded(plantedTree, { ...FILES, ...padded() })).toEqual(together);
  const order = [
    ["write", WRITER],
    ["read", READER],
  ];
  expect(together.why).toEqual(order);
  expect(together.sites).toEqual(order);
});

// Two readers whose paths differ in case: a locale's collation puts the lower-case one first, code units the upper.
test("why and the role sites sort files by code unit alike", { timeout: 120_000 }, async ({ plantedTree }) => {
  const upper = `${GRAPH_SOURCE}/B.ts`;
  const lower = `${GRAPH_SOURCE}/a.ts`;
  const read = 'import type { Note } from "./note.ts";\nexport const titleOf = (note: Note): string => note.title;';
  const { why, sites } = await recorded(plantedTree, { [NOTE]: FILES[NOTE] ?? "", [upper]: read, [lower]: read });
  const order = [
    ["read", upper],
    ["read", lower],
  ];
  expect(why).toEqual(order);
  expect(sites).toEqual(order);
});
