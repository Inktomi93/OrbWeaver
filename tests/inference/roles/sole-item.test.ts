// @subject packages/inference/src/roles/sole-item.ts
// A one-input batch's reply is the item it answered or, from a provider that answered none, an empty reply the caller
// decides about. Entry: the door's own sole-item reads.
import type { SummarizeResultItem } from "@orb/contracts/providers";
import { soleItemText, soleReplyOf } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";

const ITEM: SummarizeResultItem = {
  text: "The lamp is lit.",
  usage: { tokensIn: 3, tokensOut: 4, costUsd: null, costProvenance: "unrecorded" },
};

test("a batch that answered its one item reads as that item, and one that answered none reads as empty", () => {
  expect(soleReplyOf({ items: [ITEM] })).toEqual({ kind: "answered", item: ITEM });
  expect(soleReplyOf({ items: [] })).toEqual({ kind: "empty" });
  // The text read keeps a blank answered reply and an empty one alike, which is what its callers ask for.
  expect([soleItemText({ items: [ITEM] }), soleItemText({ items: [] }), soleItemText({ items: [{ ...ITEM, text: "" }] })]).toEqual([ITEM.text, "", ""]);
});
