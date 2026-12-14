// @subject packages/server/src/domain/word-lists/verbs/write.ts
// @subject packages/server/src/domain/word-lists/verbs/bulk.ts
// @subject packages/server/src/domain/word-lists/verbs/read.ts
// The Word lists library through the composed root's router (D358): a list keeps each phrase once, trimmed; a name is
// one owner's alone; the entry cap refuses a write past it; bulk remove and move change both lists in one write; and
// every verb is owner-scoped, so a neighbour's id answers as missing and the neighbour's own list never changes.
import { WORD_EFFECT_BAN, WORD_EFFECT_DEFAULT, WORD_LIST_ENTRIES_MAX } from "@orb/contracts/word-lists";
import { DomainConflictError, DomainNotFoundError } from "@orb/kit/errors";
import { expect, test } from "@orb/testkit/node";
import { principal } from "@orb/testkit/node/helpers";
import { WORD_LIST_REFUSAL_CODE } from "#server/domain/word-lists/contract/errors.ts";

test("a list keeps each phrase once, trimmed, in the order first written, and its name is the owner's alone", async ({ harness, services }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const caller = await harness.internalCallerFor(owner.userId);
  const created = await caller.wordLists.create({ name: "Slop", effect: WORD_EFFECT_DEFAULT, entries: ["  shivers ", "Shivers", "ministrations"] });
  expect(created.entries).toEqual(["shivers", "ministrations"]);

  const updated = await caller.wordLists.update({ id: created.id, add: ["MINISTRATIONS", "a testament to"] });
  expect(updated.entries).toEqual(["shivers", "ministrations", "a testament to"]);
  expect(await caller.wordLists.list()).toMatchObject([{ id: created.id, name: "Slop", entryCount: 3 }]);

  await expect(services.wordLists.create({ principal: owner, name: "Slop", effect: WORD_EFFECT_BAN, entries: [] })).rejects.toBeInstanceOf(DomainConflictError);
  // Positive control: another owner may hold the same name.
  const neighbor = await principal(harness, (await harness.actor()).id);
  await expect(services.wordLists.create({ principal: neighbor, name: "Slop", effect: WORD_EFFECT_BAN, entries: [] })).resolves.toMatchObject({ name: "Slop" });
});

test("a neighbour's list answers as missing to every verb, and the owner's writes leave it unchanged", async ({ harness, services }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const neighbor = await principal(harness, (await harness.actor()).id);
  const theirs = await services.wordLists.create({ principal: neighbor, name: "Theirs", effect: WORD_EFFECT_BAN, entries: ["kept"] });
  const mine = await services.wordLists.create({ principal: owner, name: "Mine", effect: WORD_EFFECT_DEFAULT, entries: ["mine"] });

  await expect(services.wordLists.get({ principal: owner, id: theirs.id })).rejects.toBeInstanceOf(DomainNotFoundError);
  await expect(services.wordLists.update({ principal: owner, id: theirs.id, add: ["x"] })).rejects.toBeInstanceOf(DomainNotFoundError);
  await expect(services.wordLists.removeWords({ principal: owner, id: theirs.id, phrases: ["kept"] })).rejects.toBeInstanceOf(DomainNotFoundError);
  await expect(services.wordLists.moveWords({ principal: owner, from: theirs.id, to: mine.id, phrases: ["kept"] })).rejects.toBeInstanceOf(DomainNotFoundError);
  await expect(services.wordLists.moveWords({ principal: owner, from: mine.id, to: theirs.id, phrases: ["mine"] })).rejects.toBeInstanceOf(DomainNotFoundError);
  await expect(services.wordLists.remove({ principal: owner, id: theirs.id })).rejects.toBeInstanceOf(DomainNotFoundError);
  expect(await services.wordLists.readByNames(owner.userId, ["Theirs", "Mine"])).toMatchObject([{ name: "Mine" }]);
  // The census counts the caller's lists alone.
  expect(await services.wordLists.count({ principal: owner })).toBe(1);
  expect(await services.wordLists.count({ principal: neighbor })).toBe(1);

  await services.wordLists.update({ principal: owner, id: mine.id, add: ["more"] });
  expect(await services.wordLists.get({ principal: neighbor, id: theirs.id })).toMatchObject({ entries: ["kept"], effect: WORD_EFFECT_BAN });
});

test("a write past the entry cap is refused and the list keeps what it held", async ({ harness, services }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const full = Array.from({ length: WORD_LIST_ENTRIES_MAX }, (_, index) => `phrase ${String(index)}`);
  const list = await services.wordLists.create({ principal: owner, name: "Full", effect: WORD_EFFECT_DEFAULT, entries: full });
  expect(list.entries).toHaveLength(WORD_LIST_ENTRIES_MAX);

  await expect(services.wordLists.update({ principal: owner, id: list.id, add: ["one more"] })).rejects.toMatchObject({
    code: WORD_LIST_REFUSAL_CODE.tooLarge,
  });
  // A phrase the list already holds adds nothing, so it is not past the cap.
  await expect(services.wordLists.update({ principal: owner, id: list.id, add: ["phrase 0"] })).resolves.toMatchObject({ entries: full });
});

test("bulk remove drops the named phrases, and a move writes both lists so a phrase is in exactly one", async ({ harness, services }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const from = await services.wordLists.create({ principal: owner, name: "From", effect: WORD_EFFECT_DEFAULT, entries: ["alpha", "beta", "gamma"] });
  const to = await services.wordLists.create({ principal: owner, name: "To", effect: WORD_EFFECT_BAN, entries: ["Beta"] });

  const removed = await services.wordLists.removeWords({ principal: owner, id: from.id, phrases: ["GAMMA", "absent"] });
  expect(removed.entries).toEqual(["alpha", "beta"]);

  const moved = await services.wordLists.moveWords({ principal: owner, from: from.id, to: to.id, phrases: ["alpha", "beta", "absent"] });
  expect(moved.from.entries).toEqual([]);
  // "beta" is already in the target under another case, so only "alpha" joins it.
  expect(moved.to.entries).toEqual(["Beta", "alpha"]);

  await expect(services.wordLists.moveWords({ principal: owner, from: to.id, to: to.id, phrases: ["alpha"] })).rejects.toMatchObject({
    code: WORD_LIST_REFUSAL_CODE.moveToSelf,
  });
});

test("a removed list is gone from the library and its count, and its name is free again", async ({ harness, services }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  const caller = await harness.internalCallerFor(owner.userId);
  const list = await services.wordLists.create({ principal: owner, name: "Once", effect: WORD_EFFECT_DEFAULT, entries: ["x"] });
  expect(await caller.wordLists.count()).toBe(1);
  await services.wordLists.remove({ principal: owner, id: list.id });
  expect(await services.wordLists.list({ principal: owner })).toEqual([]);
  expect(await caller.wordLists.count()).toBe(0);
  await expect(services.wordLists.create({ principal: owner, name: "Once", effect: WORD_EFFECT_DEFAULT, entries: [] })).resolves.toMatchObject({
    name: "Once",
  });
});
