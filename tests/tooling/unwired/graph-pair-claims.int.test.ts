// A slot and value pair is walked once for every class of file that hands it on (GraphState.fileClass), so a file of
// one class that reaches the pair first cannot hide the roles a file of another class gives it.
import { expect, test } from "@orb/testkit/tooling";
import { FRESH_BUILD, scanGraph } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphTree, libraryModule } from "./_planted.ts";

const NOTE = `${GRAPH_SOURCE}/note.ts`;
const SENDER = `${GRAPH_SOURCE}/send.ts`;
// a package-root module product source imports: product code, but its reads are the build's, not the product's
const ROOT_MODULE = "packages/a/owner.ts";

const TREE = graphTree({
  ...libraryModule(["export declare function send(body: { readonly title: string }): void;"]),
  [NOTE]: 'export interface Note { readonly title: string }\nexport const note: Note = { title: "t" };',
  [ROOT_MODULE]: 'import { send } from "lib";\nimport { note } from "./src/note.ts";\nsend(note);\nexport const sent = true;',
  // the sender imports the root module, so the program holds the root module first and it reaches the pair first
  [SENDER]: 'import { send } from "lib";\nimport { sent } from "../owner.ts";\nimport { note } from "./note.ts";\nsend(note);\nexport const both = sent;',
});

// The library's slot declares nothing of ours, so handing a Note in reads its title where it is handed: the root
// module's read and the sender's are two classes of read, and each is recorded.
test("a pair a root module hands on first still gives the product source its own read", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await scanGraph(await plantedTree(TREE), () => undefined, { ...FRESH_BUILD, why: [{ kind: "member", owner: "Note", name: "title" }] });
  expect(scan.session.why.filter(({ role }) => role === "read").map(({ site }) => site.slice(0, site.lastIndexOf(":")))).toEqual([ROOT_MODULE, SENDER]);
});
