// The doc-index row's cheaper proof on planted doc trees: a staged edit that changes nothing the indexes read, and a
// board write whose indexes the doc tool already rewrote, prove the indexes current; a hand edit of an indexed title or
// a work item's priority, a deleted doc, a stale index copy on disk and a staged path outside the docs do not.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import { newAdr, newItems, setStatus } from "../../../tooling/src/doc/index.ts";
import { docIndexesCurrent } from "../../../tooling/src/generated-files/currency.ts";
import { written } from "../doc/_written-item.ts";

const TODAY = "2026-12-12";
const FIRST = "docs/adr/0001-first.md";
const SECOND = "docs/adr/0002-second.md";
const ADR_INDEX = "docs/adr/README.md";

async function plantBoard(plantedTree: (files: Readonly<Record<string, string>>) => Promise<string>): Promise<string> {
  const root = await plantedTree({});
  newAdr({ slug: "first", title: "First" }, root, TODAY);
  newAdr({ slug: "second", title: "Second" }, root, TODAY);
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["config", "user.email", "probe@example.com"]);
  execFixtureGit(root, ["config", "user.name", "probe"]);
  execFixtureGit(root, ["add", "--all"]);
  execFixtureGit(root, ["commit", "-qm", "board"]);
  return root;
}

function edit(root: string, path: string, from: string, to: string): void {
  const text = readFileSync(join(root, path), "utf8");
  expect(text).toContain(from);
  writeFileSync(join(root, path), text.replace(from, to));
}

const proof = (root: string, touched: readonly string[]): Promise<boolean> => docIndexesCurrent({ root, touched, git: (args) => execFixtureGit(root, args) });

test("a staged body edit proves the indexes current; an indexed title edited by hand does not", async ({ plantedTree }) => {
  const root = await plantBoard(plantedTree);
  writeFileSync(join(root, FIRST), `${readFileSync(join(root, FIRST), "utf8")}\nA body line the indexes never read.\n`);
  execFixtureGit(root, ["add", FIRST]);
  expect(await proof(root, [FIRST])).toBe(true);
  // The same edit with an index copy changed on disk, unstaged: the hook would stage that copy, so the proof fails.
  edit(root, ADR_INDEX, "| D2 | [Second]", "| D2 | [Second, by hand]");
  expect(await proof(root, [FIRST])).toBe(false);
  writeFileSync(join(root, ADR_INDEX), execFixtureGit(root, ["show", `HEAD:${ADR_INDEX}`]));

  edit(root, SECOND, "# Second", "# Second, renamed");
  execFixtureGit(root, ["add", SECOND]);
  expect(await proof(root, [FIRST, SECOND])).toBe(false);
});

test("a board write whose indexes the doc tool rewrote proves them current; a stale index copy on disk does not", async ({ plantedTree }) => {
  const root = await plantBoard(plantedTree);
  const outcome = setStatus({ status: "superseded", paths: [FIRST], by: SECOND }, root, TODAY);
  expect(outcome.written).toContain(ADR_INDEX);
  execFixtureGit(root, ["add", "--all"]);
  expect(await proof(root, [FIRST, SECOND, ADR_INDEX])).toBe(true);

  // The same board write with its index copy edited by hand on disk, unstaged.
  edit(root, ADR_INDEX, "| D2 | [Second]", "| D2 | [Second, by hand]");
  expect(await proof(root, [FIRST, SECOND, ADR_INDEX])).toBe(false);
});

test("a staged work-item field only the work index reads, such as its priority, refuses the proof", async ({ plantedTree }) => {
  const root = await plantedTree({});
  const minted = newItems([written({ title: "Ledger split", kind: "work", priority: "P2", area: null, plan: null, lane: null })], root, TODAY);
  const [item] = minted.created;
  if (item === undefined) {
    throw new Error(`the mint wrote no item: ${minted.refusals.join("; ")}`);
  }
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "--all"]);
  execFixtureGit(root, ["-c", "user.email=probe@example.com", "-c", "user.name=probe", "commit", "-qm", "board"]);

  // The control: a body line leaves the item's index row as it was.
  writeFileSync(join(root, item), `${readFileSync(join(root, item), "utf8")}\nA body line the indexes never read.\n`);
  execFixtureGit(root, ["add", item]);
  expect(await proof(root, [item])).toBe(true);

  edit(root, item, "priority: P2", "priority: P1");
  execFixtureGit(root, ["add", item]);
  expect(await proof(root, [item])).toBe(false);
});

test("a staged deleted doc refuses the proof without reading the copy it no longer has", async ({ plantedTree }) => {
  const root = await plantBoard(plantedTree);
  execFixtureGit(root, ["rm", "-q", SECOND]);
  expect(await proof(root, [SECOND])).toBe(false);
});

test("a staged path outside the docs refuses the proof, so the row runs its command", async ({ plantedTree }) => {
  const root = await plantBoard(plantedTree);
  expect(await proof(root, ["tooling/src/doc/lib/indexes.ts"])).toBe(false);
});
