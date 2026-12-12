// The doc-index row's cheaper proof on planted doc trees: a staged edit that changes nothing the indexes read, and a
// board write whose indexes the doc tool already rewrote, prove the indexes current; a hand edit of an indexed title, a
// stale index copy on disk and a staged path outside the docs do not.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import { newAdr, setStatus } from "../../../tooling/src/doc/index.ts";
import { docIndexesCurrent } from "../../../tooling/src/generated-files/currency.ts";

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
  const written = setStatus({ status: "superseded", paths: [FIRST], by: SECOND }, root, TODAY);
  expect(written.written).toContain(ADR_INDEX);
  execFixtureGit(root, ["add", "--all"]);
  expect(await proof(root, [FIRST, SECOND, ADR_INDEX])).toBe(true);

  // The same board write with its index copy edited by hand on disk, unstaged.
  edit(root, ADR_INDEX, "| D2 | [Second]", "| D2 | [Second, by hand]");
  expect(await proof(root, [FIRST, SECOND, ADR_INDEX])).toBe(false);
});

test("a staged path outside the docs refuses the proof, so the row runs its command", async ({ plantedTree }) => {
  const root = await plantBoard(plantedTree);
  expect(await proof(root, ["tooling/src/doc/lib/indexes.ts"])).toBe(false);
});
