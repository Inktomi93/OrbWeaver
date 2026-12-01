// The duplicate warning: a new title resembles an item when most of its significant words are in that item's title.
// Stop words, short words and a trailing plural do not decide it, one shared word out of several does not either.

import { expect, test } from "@orb/testkit/tooling";
import type { WorkItem } from "../../../../tooling/src/doc/index.ts";
import { duplicateWarning, similarItems } from "../../../../tooling/src/doc/index.ts";

function item(id: number, title: string): WorkItem {
  return {
    id,
    path: `docs/work/${String(id).padStart(4, "0")}-x.md`,
    title,
    kind: "work",
    state: "open",
    updated: "2026-09-23",
    priority: null,
    challenge: "C",
    scores: null,
    override: null,
    area: null,
    lane: null,
    blocked: null,
    plan: null,
    evidence: null,
    reviewed: null,
  };
}

const BOARD = [
  item(3, "Split the ledger into one file per decision"),
  item(1, "Pane refresh redraws on every poll"),
  item(2, "Retry the provider handshake after a reset"),
];

test("a title that shares most of its significant words with an item matches it, whatever the stop words and plurals", () => {
  expect(similarItems("Split ledger files per decisions", BOARD)).toEqual([{ id: 3, title: BOARD[0]?.title, shared: ["split", "ledger", "file", "decision"] }]);
});

test("one shared word of several, or words that are all stop words, match nothing", () => {
  expect(similarItems("Pane colors for the sidebar", BOARD)).toEqual([]);
  expect(similarItems("the and for", BOARD)).toEqual([]);
});

test("a one-word title matches an item that holds the word, and results come back in id order", () => {
  const board = [item(9, "Handshake timeout"), item(4, "Handshake retries")];
  expect(similarItems("Handshake", board).map((match) => match.id)).toEqual([4, 9]);
});

test("the warning names each match, its shared words and the flag that skips it", () => {
  const warning = duplicateWarning("Split ledger files per decisions", similarItems("Split ledger files per decisions", BOARD));
  expect(warning).toContain('"Split ledger files per decisions" resembles item 0003 "Split the ledger into one file per decision"');
  expect(warning).toContain("pass --no-dup-check to skip this warning");
});
