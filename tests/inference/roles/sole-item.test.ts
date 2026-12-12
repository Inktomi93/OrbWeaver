// @subject packages/inference/src/roles/sole-item.ts
// A one-input batch's reply is the item it answered with text, or an empty reply: the blank item the side-gen funnel
// answers, which still carries what it spent. Entry: the door's own sole-item reads.
import type { SummarizeResultItem } from "@orb/contracts/providers";
import { soleItemText, soleReplyOf } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";

const ITEM: SummarizeResultItem = {
  text: "The lamp is lit.",
  usage: { tokensIn: 3, tokensOut: 4, costUsd: 0.002, costProvenance: "measured" },
};
const BLANK: SummarizeResultItem = { ...ITEM, text: "" };

test("a blank item reads as an empty reply that keeps its usage, and an item with text reads as answered", () => {
  expect(soleReplyOf({ items: [ITEM] })).toEqual({ kind: "answered", item: ITEM });
  expect(soleReplyOf({ items: [BLANK] })).toEqual({ kind: "empty", usage: ITEM.usage });
  // A batch that answered no item spent nothing it can name.
  expect(soleReplyOf({ items: [] })).toEqual({ kind: "empty", usage: null });
  expect([soleItemText({ items: [ITEM] }), soleItemText({ items: [BLANK] }), soleItemText({ items: [] })]).toEqual([ITEM.text, "", ""]);
});
