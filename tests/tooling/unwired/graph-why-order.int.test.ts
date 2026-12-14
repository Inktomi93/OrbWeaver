// The build walks files in chunks, each pass over a whole chunk before the next pass, so the order it records roles in
// depends on where the chunk boundaries fall. What a run reports must not.
import { expect, test } from "@orb/testkit/tooling";
import { FRESH_BUILD, scanGraph } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphTree } from "./_planted.ts";

const WRITER = `${GRAPH_SOURCE}/a-write.ts`;
const READER = `${GRAPH_SOURCE}/z-read.ts`;
// Enough files between the writer and the reader in the program's order that no chunk holds both.
const PADDING = 160;

const FILES: Readonly<Record<string, string>> = {
  [`${GRAPH_SOURCE}/note.ts`]: "export interface Note { readonly title: string }\nexport const save = (note: Note): Note => note;",
  [WRITER]: 'import { save } from "./note.ts";\nexport const saved = save({ title: "t" });',
  [READER]: 'import type { Note } from "./note.ts";\nexport const titleOf = (note: Note): string => note.title;',
};

const padded = (): Record<string, string> =>
  Object.fromEntries(
    Array.from({ length: PADDING }, (_, at) => [`${GRAPH_SOURCE}/b-pad-${String(at).padStart(3, "0")}.ts`, `export const pad${String(at)} = ${String(at)};`]),
  );

// The writer's flow pass and the reader's name pass record in one chunk name-pass first, and across two chunks writer
// first: the why record and the role sites come out the same either way.
test("why reports one order whichever chunk the writer and the reader share", { timeout: 300_000 }, async ({ plantedTree }) => {
  const why = async (files: Readonly<Record<string, string>>): Promise<readonly (readonly [string, string])[]> => {
    const root = await plantedTree(graphTree(files));
    const scan = await scanGraph(root, () => undefined, { ...FRESH_BUILD, why: [{ kind: "member", owner: "Note", name: "title" }] });
    return scan.session.why.map(({ role, site }) => [role, site.slice(0, site.lastIndexOf(":"))] as const);
  };
  const together = await why(FILES);
  expect(await why({ ...FILES, ...padded() })).toEqual(together);
  expect(together).toEqual([
    ["write", WRITER],
    ["read", READER],
  ]);
});
