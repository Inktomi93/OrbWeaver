// The board's read views beyond the columns: `search` keeps the items whose file holds every word under every
// field filter, `overview --by <field>` groups the live board by one field with the empty field last, and
// `item --from -` mints a batch read from standard input.

import { expect, test } from "@orb/testkit/tooling";
import type { OverviewGroup, WorkItem } from "../../../../tooling/src/doc/index.ts";
import {
  newItems,
  newPlan,
  OVERVIEW_GROUPS,
  overviewBy,
  parseDocCommand,
  readBatch,
  STDIN_BATCH,
  searchItems,
  setItems,
} from "../../../../tooling/src/doc/index.ts";
import { UsageError } from "../../../../tooling/src/floor/cli/run-tool.ts";
import { WRITTEN_CONTENT, written } from "../_written-item.ts";

const TODAY = "2026-09-23";
const ALL = { ids: [], states: [], area: null, plan: null, challenges: [], lane: null, priority: null, kind: null, text: null } as const;
const BASE = { kind: "work", priority: null, area: null, plan: null, lane: null } as const;

const ids = (items: readonly WorkItem[]): readonly number[] => items.map((item) => item.id);
const headers = (lines: readonly string[]): readonly string[] => lines.filter((line) => !line.startsWith("  "));
const lineIds = (lines: readonly string[]): readonly (string | undefined)[] =>
  lines.filter((line) => line.startsWith("  ")).map((line) => line.trim().split(" ")[0]);

/** Two plans ranked against their slugs' order, and items that differ on every field a filter or a group reads. */
async function board(plantedTree: (files: Readonly<Record<string, string>>) => Promise<string>): Promise<string> {
  const root = await plantedTree({});
  newPlan({ slug: "alpha", title: "Alpha", rank: 2 }, root, TODAY);
  newPlan({ slug: "zeta", title: "Zeta", rank: 1 }, root, TODAY);
  newItems([written({ ...BASE, title: "Ledger split", priority: "P1", area: "docs", plan: "alpha", challenge: "B" })], root, TODAY);
  newItems([written({ ...BASE, title: "Pane refresh", kind: "bug", area: "ui", plan: "zeta", lane: "wt/pane" })], root, TODAY);
  newItems([written({ ...BASE, title: "Waiting", priority: "P2", blocked: "on 1", content: { what: "Carries the Quokka word." } })], root, TODAY);
  newItems([written({ ...BASE, title: "Second lane", kind: "bug", lane: "wt/pane", priority: "P1" })], root, TODAY);
  // A mint needs a rank; clearing one on a blocked item leaves an unranked item for the tail group.
  setItems([3], { challenge: null }, root, TODAY);
  return root;
}

test("search keeps the items whose file holds every word in any case, under each field filter, by id", async ({ plantedTree }) => {
  const root = await board(plantedTree);
  expect(ids(searchItems(root, ALL))).toEqual([1, 2, 3, 4]);
  expect(ids(searchItems(root, { ...ALL, text: "quokka" }))).toEqual([3]);
  // Every word must appear: one word that no file holds keeps nothing.
  expect(ids(searchItems(root, { ...ALL, text: "QUOKKA carries" }))).toEqual([3]);
  expect(ids(searchItems(root, { ...ALL, text: "quokka nowhere-at-all" }))).toEqual([]);
  // The written default text is in every item, so the word filter alone keeps them all.
  expect(ids(searchItems(root, { ...ALL, text: WRITTEN_CONTENT.why.split(" ")[1] ?? "" }))).toEqual([1, 2, 3, 4]);
  expect(ids(searchItems(root, { ...ALL, lane: "wt/pane" }))).toEqual([2, 4]);
  expect(ids(searchItems(root, { ...ALL, priority: "P1" }))).toEqual([1, 4]);
  expect(ids(searchItems(root, { ...ALL, kind: "bug" }))).toEqual([2, 4]);
  expect(ids(searchItems(root, { ...ALL, plan: "zeta" }))).toEqual([2]);
  expect(ids(searchItems(root, { ...ALL, area: "docs" }))).toEqual([1]);
  expect(ids(searchItems(root, { ...ALL, challenges: ["B"] }))).toEqual([1]);
  expect(ids(searchItems(root, { ...ALL, states: ["blocked"] }))).toEqual([3]);
  expect(ids(searchItems(root, { ...ALL, kind: "bug", priority: "P1", lane: "wt/pane" }))).toEqual([4]);
  expect(searchItems(root, { ...ALL, text: "quokka" })[0]).toMatchObject({ id: 3, state: "blocked", blocked: "on 1", priority: "P2" });
});

test("overview --by groups live items by each field, plans in work order, the empty field last", async ({ plantedTree }) => {
  const root = await board(plantedTree);
  const expected: Readonly<Record<OverviewGroup, readonly string[]>> = {
    // zeta is ranked 1, so it leads although alpha sorts first by name.
    plan: ["zeta (1)", "alpha (1)", "none (2)"],
    area: ["docs (1)", "ui (1)", "none (2)"],
    priority: ["P1 (2)", "P2 (1)", "triage (1)"],
    lane: ["wt/pane (2)", "none (2)"],
    challenge: [
      "D mechanical (0)",
      "C contained (2)",
      "B standard build (1)",
      "A hard build (0)",
      "S high risk (0)",
      "SS design fork first (0)",
      "SSS owner ruling first (0)",
      "unranked (1)",
    ],
  };
  for (const by of OVERVIEW_GROUPS) {
    expect(headers(overviewBy(by, root, ALL)), by).toEqual(expected[by]);
  }
  // Inside a group, states run in column order: open before doing before blocked.
  expect(lineIds(overviewBy("priority", root, ALL))).toEqual(["0001", "0004", "0003", "0002"]);
  expect(overviewBy("lane", root, ALL)).toContain("  0002 [triage] Pane refresh {zeta} (doing: wt/pane)");
  expect(headers(overviewBy("lane", root, { ...ALL, kind: "bug", states: ["doing"] }))).toEqual(["wt/pane (2)", "none (0)"]);
});

test("search and overview --by parse into the shared filter; a bad group or kind is misuse", () => {
  expect(parseDocCommand(["search", "split", "ledger", "--lane", "wt/x", "--kind", "bug", "--priority", "P1", "--json"])).toEqual({
    kind: "search",
    json: true,
    filter: { ...ALL, lane: "wt/x", kind: "bug", priority: "P1", text: "split ledger" },
  });
  expect(parseDocCommand(["search"])).toEqual({ kind: "search", json: false, filter: ALL });
  expect(parseDocCommand(["overview", "--by", "lane", "--plan", "p"])).toEqual({ kind: "overview", by: "lane", filter: { ...ALL, plan: "p" } });
  for (const argv of [
    ["search", "--by", "lane"],
    ["search", "--kind", "chore"],
    ["overview", "--by", "kind"],
    ["overview", "--json"],
  ]) {
    expect(() => parseDocCommand(argv), argv.join(" ")).toThrow(UsageError);
  }
  expect(() => parseDocCommand(["overview", "--by-challenge"])).toThrow(/--by challenge/u);
});

test("item --from - mints the batch standard input carries, and a batch that is not JSON there is misuse", async ({ plantedTree }) => {
  const root = await plantedTree({});
  const batch = [{ title: "From stdin", kind: "tooling", challenge: "C", scores: [1, 0, 1, 1, 0], ...WRITTEN_CONTENT }];
  expect(parseDocCommand(["item", "--from", STDIN_BATCH, "--commit"])).toEqual({
    kind: "item-batch",
    from: STDIN_BATCH,
    output: { commit: true, check: false, dupCheck: true, json: false },
  });
  const minted = newItems(
    readBatch(STDIN_BATCH, root, () => JSON.stringify(batch)),
    root,
    TODAY,
  );
  expect(minted.refusals).toEqual([]);
  expect(minted.created).toEqual(["docs/work/0001-from-stdin.md"]);
  expect(searchItems(root, ALL)[0]).toMatchObject({ id: 1, title: "From stdin", kind: "tooling", challenge: "C", state: "open" });
  expect(() =>
    newItems(
      readBatch(STDIN_BATCH, root, () => "not json"),
      root,
      TODAY,
    ),
  ).toThrow(UsageError);
});
