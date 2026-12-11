// @subject packages/server/src/domain/word-lists/verbs/read.ts
// @subject packages/server/src/domain/word-lists/verbs/write.ts
// @subject packages/server/src/domain/preset/persistence/word-list-names.ts
// Which presets name a list, and what a rename does to them (D358), through the composed root's router. The usage read
// names each owned preset that attaches the list or names it as its slop list. A rename with `renamePresets` carries the
// new name into those presets in the same write; without it they keep the old name. A neighbour's preset that names a
// list of the same name is never read or written.
import type { WordListUse } from "@orb/contracts/word-lists";
import { WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import { DomainConflictError } from "@orb/kit/errors";
import { makePromptConfig } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { principal } from "@orb/testkit/node/helpers";

const ATTACHED: WordListUse = "attached";
const SLOP: WordListUse = "slop";

test("the usage read names each preset that attaches a list or names it as its slop list", async ({ harness }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const caller = await harness.internalCallerFor(owner.userId);
  const list = await caller.wordLists.create({ name: "Slop", effect: WORD_EFFECT_DEFAULT, entries: ["shivers"] });
  const both = await caller.preset.create({
    name: "Both",
    kind: "custom",
    config: makePromptConfig({ params: { wordLists: ["Slop", "Other"], slopList: "Slop" } }),
  });
  const attached = await caller.preset.create({ name: "Attached", kind: "custom", config: makePromptConfig({ params: { wordLists: ["Slop"] } }) });
  // Positive control for the filter: a preset naming only another list is left out.
  await caller.preset.create({ name: "Elsewhere", kind: "custom", config: makePromptConfig({ params: { wordLists: ["Other"] } }) });

  expect(await caller.wordLists.usage({ id: list.id })).toEqual({
    presets: [
      { id: both.id, name: "Both", uses: [ATTACHED, SLOP] },
      { id: attached.id, name: "Attached", uses: [ATTACHED] },
    ],
  });
});

test("a rename carries the new name into the presets naming the list, and only when asked", async ({ harness }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const caller = await harness.internalCallerFor(owner.userId);
  const neighbor = await principal(harness, (await harness.actor()).id);
  const theirs = await harness.internalCallerFor(neighbor.userId);
  const list = await caller.wordLists.create({ name: "Slop", effect: WORD_EFFECT_DEFAULT, entries: ["shivers"] });
  const preset = await caller.preset.create({
    name: "Mine",
    kind: "custom",
    config: makePromptConfig({ params: { wordLists: ["Slop", "Other"], slopList: "Slop" } }),
  });
  const foreign = await theirs.preset.create({ name: "Theirs", kind: "custom", config: makePromptConfig({ params: { wordLists: ["Slop"] } }) });

  await caller.wordLists.rename({ id: list.id, name: "Purple", renamePresets: true });
  expect((await caller.preset.get({ id: preset.id })).config.params).toMatchObject({ wordLists: ["Purple", "Other"], slopList: "Purple" });
  expect((await theirs.preset.get({ id: foreign.id })).config.params.wordLists).toEqual(["Slop"]);
  expect(await caller.wordLists.usage({ id: list.id })).toEqual({ presets: [{ id: preset.id, name: "Mine", uses: [ATTACHED, SLOP] }] });

  // Without the flag the presets keep the old name, which the library no longer holds.
  const renamed = await caller.wordLists.rename({ id: list.id, name: "Mauve", renamePresets: false });
  expect(renamed.name).toBe("Mauve");
  expect((await caller.preset.get({ id: preset.id })).config.params).toMatchObject({ wordLists: ["Purple", "Other"], slopList: "Purple" });
  expect(await caller.wordLists.usage({ id: list.id })).toEqual({ presets: [] });
});

test("a rename to a name the owner uses is refused, and neither the list nor its presets change", async ({ harness }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const caller = await harness.internalCallerFor(owner.userId);
  const list = await caller.wordLists.create({ name: "Slop", effect: WORD_EFFECT_DEFAULT, entries: [] });
  await caller.wordLists.create({ name: "Taken", effect: WORD_EFFECT_DEFAULT, entries: [] });
  const preset = await caller.preset.create({ name: "Mine", kind: "custom", config: makePromptConfig({ params: { wordLists: ["Slop"] } }) });

  await expect(harness.services.wordLists.rename({ principal: owner, id: list.id, name: "Taken", renamePresets: true })).rejects.toBeInstanceOf(
    DomainConflictError,
  );
  expect((await caller.wordLists.get({ id: list.id })).name).toBe("Slop");
  expect((await caller.preset.get({ id: preset.id })).config.params.wordLists).toEqual(["Slop"]);
});

test("an import preview counts what the import then does, and writes nothing", async ({ harness }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const caller = await harness.internalCallerFor(owner.userId);
  const list = await caller.wordLists.create({ name: "Slop", effect: WORD_EFFECT_DEFAULT, entries: ["shivers", "ministrations", "a testament to"] });
  const input = { format: "text", text: "shivers\nbarely above a whisper\nshivers\n", into: { kind: "existing", id: list.id, mode: "replace" } } as const;

  const preview = await caller.wordLists.previewImport(input);
  expect(preview).toMatchObject({ added: 1, removed: 2, skipped: { duplicate: 1 } });
  expect((await caller.wordLists.get({ id: list.id })).entries).toEqual(["shivers", "ministrations", "a testament to"]);

  const result = await caller.wordLists.importWords(input);
  expect({ added: result.added, removed: result.removed, skipped: result.skipped }).toEqual({ added: 1, removed: 2, skipped: preview.skipped });
  expect((await caller.wordLists.get({ id: list.id })).entries).toEqual(["shivers", "barely above a whisper"]);
});
