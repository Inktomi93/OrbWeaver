// The settings catalog teaches every setting it holds: a settings key with no teaching summary is a gap the check reports,
// because the buddy and the settings pane answer from that text alone. Layer: contract, because the subject is the catalog's
// own shape. Red: a keyed leaf with a blank summary, a `none` opt-out on a keyed leaf, or a dangling `related` ref passing as taught.
// @subject packages/contracts/src/settings-catalog/check.ts
// @subject packages/contracts/src/settings-catalog/index.ts

import { catalogTeachingGaps } from "@orb/client/lib";
import type { CatalogGroup, CatalogLeaf, CatalogSection } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { expect, test } from "@orb/testkit/node";

const STREAMING = CONFIG_CATALOG["chat-behavior"].streaming;
const KEYED_LEAF = STREAMING.settings["stream-follow"];

/** The production catalog with the streaming section's first leaf replaced. */
function withStreamFollow(leaf: CatalogLeaf): Readonly<Record<string, CatalogGroup>> {
  return {
    ...CONFIG_CATALOG,
    "chat-behavior": { ...CONFIG_CATALOG["chat-behavior"], streaming: { ...STREAMING, settings: { ...STREAMING.settings, "stream-follow": leaf } } },
  };
}

test("the production catalog teaches every setting it holds", () => {
  expect(catalogTeachingGaps(CONFIG_CATALOG)).toEqual([]);
});

test("a settings key whose teaching summary is blank is a gap that names the leaf", () => {
  const gaps = catalogTeachingGaps(withStreamFollow({ ...KEYED_LEAF, teach: { ...KEYED_LEAF.teach, summary: "  " } }));

  expect(gaps).toEqual(["leaf chat-behavior/streaming::stream-follow has an empty summary"]);
});

test("a settings key with no effect listed is a gap", () => {
  const gaps = catalogTeachingGaps(withStreamFollow({ ...KEYED_LEAF, teach: { ...KEYED_LEAF.teach, affects: [] } }));

  expect(gaps).toEqual(['leaf chat-behavior/streaming::stream-follow has an empty "affects" list or a blank entry']);
});

test("a blank entry among the effects is a gap, even beside a real one", () => {
  const gaps = catalogTeachingGaps(withStreamFollow({ ...KEYED_LEAF, teach: { ...KEYED_LEAF.teach, affects: ["the transcript's scroll behavior", " "] } }));

  expect(gaps).toEqual(['leaf chat-behavior/streaming::stream-follow has an empty "affects" list or a blank entry']);
});

test("a section's own teaching is checked and named, and a section that teaches nothing at section level is not a gap", () => {
  const withSection = (section: CatalogSection): Readonly<Record<string, CatalogGroup>> => ({
    ...CONFIG_CATALOG,
    "chat-behavior": { ...CONFIG_CATALOG["chat-behavior"], streaming: section },
  });

  expect(catalogTeachingGaps(withSection({ ...STREAMING, teach: { ...STREAMING.teach, summary: "" } }))).toEqual([
    "section chat-behavior/streaming has an empty summary",
  ]);
  expect(catalogTeachingGaps(withSection({ label: STREAMING.label, settings: STREAMING.settings }))).toEqual([]);
});

test("a settings key cannot opt out of teaching, while a row that writes no key can, with a reason", () => {
  const optedOutWithKey = catalogTeachingGaps(withStreamFollow({ label: KEYED_LEAF.label, key: KEYED_LEAF.key, teach: { none: "the pane explains it" } }));
  const optedOutWithoutKey = catalogTeachingGaps(withStreamFollow({ label: KEYED_LEAF.label, teach: { none: "a composite row" } }));
  const optedOutWithoutReason = catalogTeachingGaps(withStreamFollow({ label: KEYED_LEAF.label, teach: { none: " " } }));

  expect(optedOutWithKey).toEqual([`leaf chat-behavior/streaming::stream-follow writes "${KEYED_LEAF.key}" and has no teaching summary`]);
  expect(optedOutWithoutKey).toEqual([]);
  expect(optedOutWithoutReason).toEqual(["leaf chat-behavior/streaming::stream-follow opts out of teaching without a reason"]);
});

test("a related ref to a setting the catalog does not hold is a gap, and one it holds is not", () => {
  const related = (setting: string): CatalogLeaf => ({
    ...KEYED_LEAF,
    teach: { ...KEYED_LEAF.teach, related: [{ group: "chat-behavior", sub: "streaming", setting }] },
  });

  expect(catalogTeachingGaps(withStreamFollow(related("smooth-stream")))).toEqual([]);
  expect(catalogTeachingGaps(withStreamFollow(related("no-such-setting")))).toEqual([
    "leaf chat-behavior/streaming::stream-follow relates to chat-behavior/streaming::no-such-setting, which the catalog does not hold",
  ]);
});
