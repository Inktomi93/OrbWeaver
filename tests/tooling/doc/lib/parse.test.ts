// The argv parser: every verb's shape, the list-taking forms, and misuse refused as UsageError so the cli
// exits 3, never 1 or 2.

import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { parseDocCommand, USAGE } from "../../../../tooling/src/doc/index.ts";
import { UsageError } from "../../../../tooling/src/floor/cli/run-tool.ts";
import { WRITTEN_CONTENT } from "../_written-item.ts";

const TEXT_FLAGS = ["--what", WRITTEN_CONTENT.what, "--why", WRITTEN_CONTENT.why, "--done", WRITTEN_CONTENT.done];

test("the minting verbs", () => {
  expect(parseDocCommand(["new", "adr", "a-slug", "--title", "A title", "--decision", "Do it.", "--alternatives", "None."])).toEqual({
    kind: "new-adr",
    slug: "a-slug",
    title: "A title",
    content: { decision: "Do it.", alternatives: "None." },
  });
  expect(parseDocCommand(["new", "plan", "p", "--rank", "3", "--test-plan", "One test."])).toEqual({
    kind: "new-plan",
    slug: "p",
    title: null,
    rank: 3,
    content: { "test-plan": "One test." },
  });
  expect(parseDocCommand(["item", "Fix", "the", "thing", "--kind", "bug", "--priority", "P1", "--lane", "cb-x", ...TEXT_FLAGS])).toEqual({
    kind: "item",
    input: {
      title: "Fix the thing",
      kind: "bug",
      priority: "P1",
      challenge: null,
      scores: null,
      override: null,
      area: null,
      plan: null,
      lane: "cb-x",
      blocked: null,
      content: WRITTEN_CONTENT,
    },
    output: { commit: false, check: false, dupCheck: true, json: false },
  });
  expect(parseDocCommand(["item", "Wait", "--kind", "work", "--blocked", "on 3", ...TEXT_FLAGS])).toEqual({
    kind: "item",
    input: {
      title: "Wait",
      kind: "work",
      priority: null,
      challenge: null,
      scores: null,
      override: null,
      area: null,
      plan: null,
      lane: null,
      blocked: "on 3",
      content: WRITTEN_CONTENT,
    },
    output: { commit: false, check: false, dupCheck: true, json: false },
  });
  expect(parseDocCommand(["item", "--from", "items.json"])).toEqual({
    kind: "item-batch",
    from: "items.json",
    output: { commit: false, check: false, dupCheck: true, json: false },
  });
});

test("set takes a leading run of ids, the state last, and only the flags it was given", () => {
  expect(parseDocCommand(["set", "12", "14", "blocked", "--blocked", "on 1", "--priority", "-"])).toEqual({
    kind: "set",
    ids: [12, 14],
    patch: { state: "blocked", blocked: "on 1", priority: null },
    commit: false,
  });
  expect(parseDocCommand(["land", "3", "--evidence", "abc"])).toEqual({ kind: "land", ids: [3], evidence: "abc", json: false });
  expect(parseDocCommand(["land", "--merged"])).toEqual({ kind: "land-merged", headMerge: false, json: false });
  expect(parseDocCommand(["land", "--merged", "--head-merge"])).toEqual({ kind: "land-merged", headMerge: true, json: false });
  expect(parseDocCommand(["status", "superseded", "docs/adr/0001-a.md", "--by", "docs/adr/0002-b.md"])).toEqual({
    kind: "status",
    status: "superseded",
    paths: ["docs/adr/0001-a.md"],
    by: "docs/adr/0002-b.md",
    docKind: null,
    blocked: null,
  });
  expect(parseDocCommand(["status", "active", "docs/law/x.md", "--kind", "law"])).toEqual({
    kind: "status",
    status: "active",
    paths: ["docs/law/x.md"],
    by: null,
    docKind: "law",
    blocked: null,
  });
  expect(parseDocCommand(["status", "parked", "docs/plans/p/design.md", "--blocked", "wake path x"])).toEqual({
    kind: "status",
    status: "parked",
    paths: ["docs/plans/p/design.md"],
    by: null,
    docKind: null,
    blocked: "wake path x",
  });
  expect(parseDocCommand(["new", "law", "review-rules", "--title", "Review rules"])).toEqual({ kind: "new-law", slug: "review-rules", title: "Review rules" });
  expect(parseDocCommand(["set", "3", "--kind", "work", "--plan", "none"])).toEqual({
    kind: "set",
    ids: [3],
    patch: { kind: "work", plan: null },
    commit: false,
  });
  expect(parseDocCommand(["set", "3", "open", "--title", "A new title"])).toEqual({
    kind: "set",
    ids: [3],
    patch: { state: "open", title: "A new title" },
    commit: false,
  });
  expect(parseDocCommand(["remove", "3", "docs/adr/0001-a.md"])).toEqual({ kind: "remove", targets: ["3", "docs/adr/0001-a.md"] });
  expect(parseDocCommand(["review", "docs/law/*.md"])).toEqual({ kind: "review", patterns: ["docs/law/*.md"] });
  expect(parseDocCommand(["due"])).toEqual({ kind: "due", patterns: [] });
});

const VERBS = [
  "new",
  "item",
  "status",
  "set",
  "edit",
  "show",
  "path",
  "remove",
  "land",
  "index",
  "review",
  "due",
  "overview",
  "search",
  "drift",
  "stats",
  "next",
  "format",
];

test("<verb> --help and -h are help for that verb alone; a bare doc, help, --help and -h are the full usage", () => {
  for (const verb of VERBS) {
    for (const flag of ["--help", "-h"]) {
      const command = parseDocCommand([verb, "stray", flag]);
      if (command.kind !== "help") {
        throw new Error(`${verb} ${flag} parsed as ${command.kind}`);
      }
      const heads = command.text.split("\n").filter((line) => !/^ {3}/u.test(line));
      expect(heads.length).toBeGreaterThan(0);
      expect(nonEmpty(heads).every((line) => line.startsWith(`  ${verb} `) || line === `  ${verb}`)).toBe(true);
    }
  }
  for (const argv of [[], ["help"], ["--help"], ["-h"]]) {
    expect(parseDocCommand(argv)).toEqual({ kind: "help", text: USAGE });
  }
});

test("--commit rides on set, item and item --from in any position and changes nothing else; land --stage is its own command", () => {
  expect(parseDocCommand(["set", "1", "--commit", "2", "3", "doing", "--lane", "b"])).toEqual({
    kind: "set",
    ids: [1, 2, 3],
    patch: { state: "doing", lane: "b" },
    commit: true,
  });
  expect(parseDocCommand(["item", "--commit", "Fix", "it", "--kind", "bug", ...TEXT_FLAGS])).toMatchObject({
    kind: "item",
    input: { title: "Fix it", kind: "bug" },
    output: { commit: true, check: false, dupCheck: true, json: false },
  });
  expect(parseDocCommand(["item", "--from", "items.json", "--commit"])).toEqual({
    kind: "item-batch",
    from: "items.json",
    output: { commit: true, check: false, dupCheck: true, json: false },
  });
  expect(parseDocCommand(["land", "12", "14", "--stage"])).toEqual({ kind: "land-stage", ids: [12, 14], json: false });
  expect(parseDocCommand(["land", "--stage", "3"])).toEqual({ kind: "land-stage", ids: [3], json: false });
});

test("edit takes one id and the section flags it replaces; show takes a run of ids", () => {
  expect(parseDocCommand(["edit", "12", "--why", "A new reason.", "--done", "The bar.", "--commit"])).toEqual({
    kind: "edit",
    id: 12,
    sections: { why: "A new reason.", done: "The bar." },
    commit: true,
  });
  expect(parseDocCommand(["edit", "--what", "x", "5"])).toEqual({ kind: "edit", id: 5, sections: { what: "x" }, commit: false });
  expect(parseDocCommand(["edit", "5", "--evidence", "Ran the suite."])).toEqual({
    kind: "edit",
    id: 5,
    sections: { evidence: "Ran the suite." },
    commit: false,
  });
  expect(parseDocCommand(["show", "3", "1", "2"])).toEqual({ kind: "show", ids: [3, 1, 2], view: { mode: "file" } });
  for (const argv of [
    ["item", "A title", "--kind", "work", "--evidence", "x"],
    ["edit", "5"],
    ["edit", "--what", "x"],
    ["edit", "1", "2", "--what", "x"],
    ["edit", "one", "--what", "x"],
    ["edit", "5", "--lane", "x"],
    ["show"],
    ["show", "one"],
    ["show", "1", "--commit"],
  ]) {
    expect(() => parseDocCommand(argv)).toThrow(UsageError);
  }
});

test("overview reads repeated or comma-separated --status and one --area; no filter is the whole board", () => {
  expect(parseDocCommand(["overview"])).toEqual({
    kind: "overview",
    by: null,
    filter: { ids: [], states: [], area: null, plan: null, challenges: [], lane: null, priority: null, kind: null, text: null },
  });
  expect(parseDocCommand(["overview", "--status", "open,doing", "--status", "blocked", "--area", "ui"])).toEqual({
    kind: "overview",
    by: null,
    filter: { ids: [], states: ["open", "doing", "blocked"], area: "ui", plan: null, challenges: [], lane: null, priority: null, kind: null, text: null },
  });
  expect(parseDocCommand(["overview", "--status", "open,"])).toEqual({
    kind: "overview",
    by: null,
    filter: { ids: [], states: ["open"], area: null, plan: null, challenges: [], lane: null, priority: null, kind: null, text: null },
  });
  for (const argv of [
    ["overview", "--status", "done"],
    ["overview", "--status", "open,bogus"],
    ["overview", "open"],
    ["overview", "--lane"],
    ["overview", "--by", "state"],
    ["overview", "--by-challenge"],
    ["overview", "--kind", "chore"],
  ]) {
    expect(() => parseDocCommand(argv)).toThrow(UsageError);
  }
});

test("a likely misspelling is refused with the corrected command in the message", () => {
  const cases: readonly (readonly [readonly string[], RegExp])[] = [
    [["item", "--title", "Fix it", "--kind", "bug"], /pnpm doc item "Fix it" --kind/u],
    [["set", "12", "14", "--state", "done"], /pnpm doc set 12 14 done/u],
    [["set", "12", "--status", "doing"], /pnpm doc set 12 doing/u],
    [["set", "12", "landed"], /landed is not a state/u],
    [["land", "12", "abc1234"], /pnpm doc land 12 --evidence abc1234/u],
    [["status", "done", "12"], /pnpm doc set 12 done/u],
    [["new", "item", "Fix it"], /pnpm doc item "<title>"/u],
  ];
  for (const [argv, fix] of cases) {
    expect(() => parseDocCommand(argv)).toThrow(fix);
  }
  // `set` is offered only for an item state; a doc status on an id goes on to the tool's own refusal.
  expect(parseDocCommand(["status", "accepted", "12"])).toMatchObject({ kind: "status", status: "accepted", paths: ["12"] });
});

test("--ids takes lists and ranges on overview, search and show, beside the positional ids", () => {
  expect(parseDocCommand(["overview", "--ids", "4218-4220,4230"])).toMatchObject({ kind: "overview", filter: { ids: [4218, 4219, 4220, 4230] } });
  expect(parseDocCommand(["search", "ledger", "--ids", "3-4"])).toMatchObject({ kind: "search", filter: { ids: [3, 4], text: "ledger" } });
  expect(parseDocCommand(["show", "9", "--ids", "3-4,9"])).toMatchObject({ kind: "show", ids: [9, 3, 4] });
  expect(parseDocCommand(["show", "--ids", "5-6"])).toMatchObject({ kind: "show", ids: [5, 6], view: { mode: "file" } });
  for (const argv of [["overview", "--ids", "9-3"], ["search", "--ids", "x"], ["show", "--ids"], ["show"], ["show", "--sections", "what"]]) {
    expect(() => parseDocCommand(argv), argv.join(" ")).toThrow(UsageError);
  }
});

test("show --brief and show --sections are two views; a section off the item's four is misuse", () => {
  expect(parseDocCommand(["show", "7", "--brief"])).toMatchObject({ kind: "show", ids: [7], view: { mode: "brief" } });
  expect(parseDocCommand(["show", "7", "--sections", "done,what"])).toMatchObject({ view: { mode: "sections", sections: ["what", "done"] } });
  for (const argv of [
    ["show", "7", "--brief", "--sections", "what"],
    ["show", "7", "--sections", "title"],
    ["show", "7", "--sections", "what,nope"],
  ]) {
    expect(() => parseDocCommand(argv), argv.join(" ")).toThrow(UsageError);
  }
});

test("item takes --check, --json and --no-dup-check as switches, and --check refuses --commit", () => {
  const base = ["item", "Fix it", "--kind", "bug", "--challenge", "C", ...TEXT_FLAGS];
  expect(parseDocCommand([...base, "--check", "--no-dup-check", "--json"])).toMatchObject({
    kind: "item",
    output: { commit: false, check: true, dupCheck: false, json: true },
  });
  expect(parseDocCommand(["item", "--from", "-", "--check"])).toMatchObject({ kind: "item-batch", output: { check: true, dupCheck: true } });
  expect(() => parseDocCommand([...base, "--check", "--commit"])).toThrow(/writes nothing/u);
  expect(() => parseDocCommand(["item", "--from", "-", "--check", "--commit"])).toThrow(UsageError);
});

test("land takes --json on every form; path, stats, next and drift parse their own flags and refuse strays", () => {
  expect(parseDocCommand(["land", "3", "--evidence", "HEAD", "--json"])).toEqual({ kind: "land", ids: [3], evidence: "HEAD", json: true });
  expect(parseDocCommand(["land", "3", "--stage", "--json"])).toEqual({ kind: "land-stage", ids: [3], json: true });
  expect(parseDocCommand(["land", "--merged", "--head-merge", "--json"])).toEqual({ kind: "land-merged", headMerge: true, json: true });
  expect(parseDocCommand(["path", "3", "5"])).toEqual({ kind: "path", ids: [3, 5] });
  expect(parseDocCommand(["drift"])).toEqual({ kind: "drift", mode: "full" });
  expect(parseDocCommand(["drift", "--full"])).toEqual({ kind: "drift", mode: "full" });
  expect(parseDocCommand(["drift", "--summary"])).toEqual({ kind: "drift", mode: "summary" });
  expect(parseDocCommand(["drift", "--summary", "--full"])).toEqual({ kind: "drift", mode: "summary-full" });
  expect(parseDocCommand(["stats", "--json", "--days", "7"])).toEqual({ kind: "stats", days: 7, json: true });
  expect(parseDocCommand(["next", "--plan", "p", "--area", "docs", "--limit", "5"])).toEqual({ kind: "next", plan: "p", area: "docs", limit: 5 });
  expect(parseDocCommand(["next"])).toEqual({ kind: "next", plan: null, area: null, limit: null });
  for (const argv of [["path"], ["path", "x"], ["drift", "now"], ["stats", "7"], ["stats", "--days", "0"], ["next", "--limit", "many"], ["next", "p"]]) {
    expect(() => parseDocCommand(argv), argv.join(" ")).toThrow(UsageError);
  }
  expect(parseDocCommand(["stats"])).toMatchObject({ kind: "stats", json: false });
});

test("misuse is a UsageError: an unknown verb, a bad slug, a missing required flag, an unknown flag, a non-numeric id", () => {
  for (const argv of [
    ["frobnicate"],
    ["new", "adr", "Not A Slug"],
    ["item", "x"],
    ["item", "--from", "items.json", "--kind", "work"],
    ["item", "Title", "--from", "items.json"],
    ["new", "adr", "a", "--goal", "a plan flag"],
    ["new", "plan", "p", "--rank", "1", "--decision", "an ADR flag"],
    ["new", "plan", "p"],
    ["new", "plan", "p", "--rank", "0"],
    ["new", "plan", "p", "--rank", "two"],
    ["new", "plan", "p", "--rank", "1.5"],
    ["new", "adr", "a", "--rank", "1"],
    ["set", "1", "done", "--bogus", "y"],
    ["set", "one", "done"],
    ["set", "1", "sideways"],
    ["set", "1"],
    ["set", "1", "2", "--title", "One title for two items"],
    ["set", "1", "--kind", "adr"],
    ["remove"],
    ["remove", "3", "--force"],
    ["land", "--merged", "--bogus"],
    ["land", "--merged", "--head-merge", "extra"],
    ["land", "--merged", "--stage"],
    ["land", "3", "--stage", "--evidence", "abc1234"],
    ["land", "3", "--evidence", "abc1234", "--stage"],
    ["land", "--stage"],
    ["land", "abc1234", "--stage"],
    ["land", "3"],
    ["set", "1", "--commit"],
    ["set", "1", "doing", "--title", "A new title", "--commit"],
    ["set", "1", "doing", "--lane", "--commit"],
    ["item", "--from", "items.json", "--commit", "--kind", "work"],
    ["item", "Title", "--kind", "work", "--commit", "--bogus"],
    ["land", "3", "--evidence", "abc1234", "--commit"],
    ["archive", "p"],
    ["new", "law", "Not A Slug"],
    ["new", "law", "x", "--context", "an ADR flag"],
  ]) {
    expect(() => parseDocCommand(argv)).toThrow(UsageError);
  }
});
