// @subject packages/server/src/domain/word-lists/verbs/seed.ts
// @subject packages/default-content/src/word-lists.ts
// The shipped Word lists through the real user seed (D263): an account is seeded the licensed slop lists, unattached,
// each naming its source and licence; their phrases and effects are the antislop proxy's own `rp` build over the same
// two sources; a list the user already holds under a shipped name is left as it is; and no source without a stated
// licence ships.
//
// `antislop-rp-reference.json` is that build's output, written by the proxy builder itself (`antislop/lists.py`, its
// `unify` over `paech_weighted("slop_phrase_prob_adjustments.json")` and `paech_ranked("slop_phrases_2025-04-07.json")`,
// each row `[text, weight, round(ln weight)]`), so the reference is never this repository's own derivation.

import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WORD_EFFECT_BAN, wordPhraseKey } from "@orb/contracts/word-lists";
import { SEED_MANIFEST } from "@orb/default-content";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { principal } from "@orb/testkit/node/helpers";
import { vi } from "vitest";
import { z } from "zod";

const referenceSchema = z.array(z.tuple([z.string(), z.number().positive().lt(1), z.int()]));
const SHIPPED = SEED_MANIFEST.flatMap((item) => (item.kind === "wordList" ? [item] : []));
const REFERENCE_FILE = join(dirname(fileURLToPath(import.meta.url)), "antislop-rp-reference.json");
const SOURCE_ROOT = join(dirname(fileURLToPath(import.meta.resolve("@orb/default-content"))), "..", "word-lists");

test("a seeded account holds the shipped lists, unattached, each naming its source and licence, with the proxy build's phrases and effects", async ({
  harness,
  app,
  services,
}) => {
  const owner = await principal(harness, (await harness.actor()).id);
  // Positive control: an account the seed has not reached holds no list.
  expect(await services.wordLists.list({ principal: owner })).toEqual([]);
  await app.contentSeeder.ensureSeeded(owner);

  const summaries = await services.wordLists.list({ principal: owner });
  expect(summaries.map((list) => list.name).toSorted()).toEqual(SHIPPED.map((item) => item.name).toSorted());
  const shipped = new Map<string, number>();
  for (const summary of summaries) {
    expect(summary.source).toEqual({
      name: "antislop-sampler",
      author: "Sam Paech",
      url: "https://github.com/sam-paech/antislop-sampler",
      licence: "Apache-2.0",
    });
    expect((await services.wordLists.usage({ principal: owner, id: summary.id })).presets).toEqual([]);
    const list = await services.wordLists.get({ principal: owner, id: summary.id });
    expect(list.entries.length).toBeGreaterThan(0);
    for (const phrase of list.entries) {
      shipped.set(wordPhraseKey(phrase), list.effect);
    }
  }

  const rows = referenceSchema.parse(JSON.parse(await readFile(REFERENCE_FILE, "utf8")));
  const expected = new Map(rows.map(([text, , effect]) => [wordPhraseKey(text), effect]));
  // Every reference row is its own entry under the matcher's normal form, so the two maps compare one to one.
  expect(expected.size).toBe(rows.length);
  expect(shipped.size).toBe(expected.size);
  expect(Object.fromEntries(shipped)).toEqual(Object.fromEntries(expected));
  // The proxy build's strongest multiplier, 1/32, lands at -3; none of these sources holds a ban.
  expect(shipped.get(wordPhraseKey("testament to"))).toBe(-3);
  expect([...shipped.values()].includes(WORD_EFFECT_BAN)).toBe(false);
});

test("a list the user already holds under a shipped name is left as it is, the rest still seed, and the item settles", async ({
  harness,
  db,
  clock,
  app,
  services,
}) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const [taken, ...rest] = SHIPPED;
  if (taken === undefined) {
    throw new Error("the manifest ships no word list");
  }
  const mine = await services.wordLists.create({ principal: owner, name: taken.name, effect: WORD_EFFECT_BAN, entries: ["my own phrase"] });
  await app.contentSeeder.ensureSeeded(owner);

  const held = await services.wordLists.get({ principal: owner, id: mine.id });
  expect(held).toMatchObject({ name: taken.name, effect: WORD_EFFECT_BAN, entries: ["my own phrase"], source: null });
  const names = (await services.wordLists.list({ principal: owner })).map((list) => list.name).toSorted();
  expect(names).toEqual(SHIPPED.map((item) => item.name).toSorted());
  expect(rest.length).toBeGreaterThan(0);
  // Every item settled and recorded its key, so a restarted server's cold pass creates no list.
  await using restarted = await createServerHarness({ db, ownerId: harness.ownerId, clock, ids: harness.ids });
  const creates = vi.spyOn(restarted.services.wordLists, "create");
  await restarted.app.contentSeeder.ensureSeeded(await restarted.principalFor(owner.userId));
  expect(creates).not.toHaveBeenCalled();
  expect((await restarted.services.wordLists.list({ principal: owner })).length).toBe(SHIPPED.length);
});

test("the shipped lists sort strongest push-down first, so the library lists the set in order", () => {
  const byName = SHIPPED.toSorted((left, right) => left.name.localeCompare(right.name));
  expect(byName.map((item) => item.effect)).toEqual(SHIPPED.map((item) => item.effect).toSorted((left, right) => left - right));
  expect(new Set(SHIPPED.map((item) => item.effect)).size).toBe(SHIPPED.length);
});

test("only sources with a stated licence ship, each with its licence and notice beside it", async () => {
  expect(await readdir(SOURCE_ROOT)).toEqual(["antislop-sampler"]);
  expect((await readdir(join(SOURCE_ROOT, "antislop-sampler"))).toSorted()).toEqual([
    "LICENSE",
    "NOTICE",
    "slop_phrase_prob_adjustments.json",
    "slop_phrases_2025-04-07.json",
  ]);
});
