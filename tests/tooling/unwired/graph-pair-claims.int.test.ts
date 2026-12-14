// A slot and value pair is walked once for every file that hands it on (flows.ts `Flows`), so a file that reaches the
// pair first cannot hide the roles or the sites another file gives it, whether or not the two files are of one kind.
import { expect, test } from "@orb/testkit/tooling";
import { FRESH_BUILD } from "../../../tooling/src/unwired/index.ts";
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
