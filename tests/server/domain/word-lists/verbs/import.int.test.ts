// @subject packages/server/src/domain/word-lists/verbs/bulk.ts
// @subject packages/server/src/domain/word-lists/substrate/entries.ts
// The one import path (D358), through the composed root's router: each format reads into a new list or an existing one,
// merge keeps what the list held and replace does not, and every row a phrase list cannot hold is counted by why. Text
// that is not the format it names is refused, and the list it named is unchanged.
import type { WordImportFormat, WordImportSkip } from "@orb/contracts/word-lists";
import { WORD_EFFECT_BAN, WORD_EFFECT_DEFAULT, WORD_IMPORT_FORMATS, WORD_PHRASE_MAX } from "@orb/contracts/word-lists";
import { expect, test } from "@orb/testkit/node";
import { principal } from "@orb/testkit/node/helpers";
import { WORD_LIST_REFUSAL_CODE } from "#server/domain/word-lists/contract/errors.ts";

const LONG = "x".repeat(WORD_PHRASE_MAX + 1);

const NO_SKIPS: Readonly<Record<WordImportSkip, number>> = { duplicate: 0, blank: 0, "too-long": 0, pattern: 0, unreadable: 0 };

// One sample per format, each holding a duplicate and its own kind of unusable row. Total over the formats, so a new one
// fails `tsc` here until it has a case.
const SAMPLES: {
  readonly [F in WordImportFormat]: { readonly text: string; readonly entries: readonly string[]; readonly skipped: Partial<Record<WordImportSkip, number>> };
} = {
  text: {
    text: `# a comment\nshivers\n\n  ministrations  \nShivers\n${LONG}\n`,
    entries: ["shivers", "ministrations"],
    // One blank line between the phrases; the newline that ends the file opens no blank line after it.
    skipped: { duplicate: 1, blank: 1, "too-long": 1 },
  },
  json: {
    text: JSON.stringify({ name: "Export", effect: -40, entries: ["shivers", 7, "shivers"] }),
    entries: ["shivers"],
    skipped: { duplicate: 1, unreadable: 1 },
  },
  antislop: {
    text: JSON.stringify([
      ["shivers", 0.5, true],
      ["re:\\bpurr(ed|s)?\\b", 1, false],
      ["", 1, true],
      ["a testament to", 1, true],
    ]),
    entries: ["shivers", "a testament to"],
    skipped: { pattern: 1, blank: 1 },
  },
  sillytavern: {
    text: JSON.stringify([{ text: "shivers", value: -50 }, { value: -10 }, { text: "ministrations", value: -100 }]),
    entries: ["shivers", "ministrations"],
    skipped: { unreadable: 1 },
  },
};

test.for(WORD_IMPORT_FORMATS)("a %s import reads its phrases into a new list and counts each row it could not hold", async (format, { harness }) => {
  const sample = SAMPLES[format];
  const owner = await principal(harness, (await harness.actor()).id);
  const caller = await harness.internalCallerFor(owner.userId);
  const result = await caller.wordLists.importWords({ format, text: sample.text, into: { kind: "new", name: "Imported", effect: WORD_EFFECT_DEFAULT } });
  expect(result.added).toBe(sample.entries.length);
  expect(result.skipped).toEqual({ ...NO_SKIPS, ...sample.skipped });
  expect(await caller.wordLists.get({ id: result.list.id })).toMatchObject({ name: "Imported", effect: WORD_EFFECT_DEFAULT, entries: sample.entries });
});

test("an import into an existing list merges after its phrases, or replaces them", async ({ harness, services }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const list = await services.wordLists.create({ principal: owner, name: "Bans", effect: WORD_EFFECT_BAN, entries: ["old", "shared"] });

  const merged = await services.wordLists.importWords({
    principal: owner,
    input: { format: "text", text: "Shared\nnew", into: { kind: "existing", id: list.id, mode: "merge" } },
  });
  expect({ added: merged.added, duplicate: merged.skipped.duplicate }).toEqual({ added: 1, duplicate: 1 });
  expect((await services.wordLists.get({ principal: owner, id: list.id })).entries).toEqual(["old", "shared", "new"]);

  const replaced = await services.wordLists.importWords({
    principal: owner,
    input: { format: "text", text: "only", into: { kind: "existing", id: list.id, mode: "replace" } },
  });
  expect(replaced.list.entryCount).toBe(1);
  expect(await services.wordLists.get({ principal: owner, id: list.id })).toMatchObject({ entries: ["only"], effect: WORD_EFFECT_BAN });
});

test("text that is not the format it names is refused, and neither a new nor the named list is written", async ({ harness, services }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const list = await services.wordLists.create({ principal: owner, name: "Kept", effect: WORD_EFFECT_DEFAULT, entries: ["kept"] });

  for (const into of [{ kind: "new", name: "Never", effect: WORD_EFFECT_DEFAULT } as const, { kind: "existing", id: list.id, mode: "replace" } as const]) {
    await expect(services.wordLists.importWords({ principal: owner, input: { format: "json", text: "not json", into } })).rejects.toMatchObject({
      code: WORD_LIST_REFUSAL_CODE.importUnreadable,
    });
    await expect(services.wordLists.importWords({ principal: owner, input: { format: "antislop", text: '{"a":1}', into } })).rejects.toMatchObject({
      code: WORD_LIST_REFUSAL_CODE.importUnreadable,
    });
  }
  expect(await services.wordLists.list({ principal: owner })).toMatchObject([{ name: "Kept", entryCount: 1 }]);
});
