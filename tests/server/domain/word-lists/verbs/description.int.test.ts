// @subject packages/server/src/domain/word-lists/verbs/write.ts
// @subject packages/server/src/domain/word-lists/verbs/bulk.ts
// @subject packages/server/src/domain/word-lists/verbs/portability.ts
// A Word list's description: the owner writes, changes and clears it, and a blank one is none, NUL counted as nothing;
// each shipped list arrives with its own; a shared list file read as a list file brings its description to a new list but
// never onto a list the owner holds, and the same file read as plain lines brings none; and a backup restore lands it on
// another box.
import { WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import { SEED_MANIFEST } from "@orb/default-content";
import { expect, test } from "@orb/testkit/node";
import { exportLibrary, restoreBundleTally, signedInBox } from "@orb/testkit/node/composed";
import { principal } from "@orb/testkit/node/helpers";

const WORD_LISTS = "word-lists";
const SHIPPED = SEED_MANIFEST.flatMap((item) => (item.kind === "wordList" ? [item] : []));
const FOR_NARRATION = "Phrases my narrator leans on.";

test("the owner writes, changes and clears a list's description, and a blank one is stored as none", async ({ harness }) => {
  const caller = await harness.internalCallerFor(harness.ownerId);
  const described = await caller.wordLists.create({ name: "Narration", description: FOR_NARRATION, entries: ["delve"] });
  const bare = await caller.wordLists.create({ name: "Bare", entries: ["tapestry"] });
  expect(described.description).toBe(FOR_NARRATION);
  expect(bare.description).toBeNull();
  // The library's rows carry it, so the list pane can show it without reading each list.
  expect((await caller.wordLists.list()).map(({ name, description }) => ({ name, description }))).toEqual([
    { name: "Bare", description: null },
    { name: "Narration", description: FOR_NARRATION },
  ]);

  expect((await caller.wordLists.update({ id: bare.id, description: "Mine now." })).description).toBe("Mine now.");
  // An update that names no description leaves it as it is.
  expect((await caller.wordLists.update({ id: bare.id, effect: -10 })).description).toBe("Mine now.");
  expect((await caller.wordLists.update({ id: bare.id, description: "   " })).description).toBeNull();
  // The column drops NUL, so a description of NUL and whitespace is as blank as one of whitespace alone.
  expect((await caller.wordLists.update({ id: bare.id, description: "Mine again." })).description).toBe("Mine again.");
  expect((await caller.wordLists.update({ id: bare.id, description: " \u0000 " })).description).toBeNull();
  expect((await caller.wordLists.create({ name: "Nul", description: "\u0000", entries: [] })).description).toBeNull();
  expect((await caller.wordLists.update({ id: described.id, description: null })).description).toBeNull();
  expect((await caller.wordLists.get({ id: described.id })).description).toBeNull();
});

test("each shipped list arrives with its own description", async ({ harness, app, services }) => {
  const owner = await principal(harness, (await harness.actor()).id);
  await app.contentSeeder.ensureSeeded(owner);
  const seeded = new Map((await services.wordLists.list({ principal: owner })).map((list) => [list.name, list.description]));
  expect(seeded.size).toBe(SHIPPED.length);
  for (const item of SHIPPED) {
    expect(seeded.get(item.name)).toBe(item.description);
  }
  // The three describe three different lists.
  expect(new Set(seeded.values()).size).toBe(SHIPPED.length);
});

test("a shared list file brings its description to a new list and never onto a list the owner holds", async ({ harness }) => {
  const caller = await harness.internalCallerFor(harness.ownerId);
  const shared = await caller.wordLists.create({ name: "Shared", description: FOR_NARRATION, entries: ["delve", "tapestry"] });
  const file = await caller.wordLists.exportList({ id: shared.id });

  const landed = await caller.wordLists.importWords({ format: "json", text: file.fileText, into: { kind: "new", name: "Copy", effect: WORD_EFFECT_DEFAULT } });
  expect((await caller.wordLists.get({ id: landed.list.id })).description).toBe(FOR_NARRATION);

  const held = await caller.wordLists.create({ name: "Held", description: "My own words.", entries: ["shivers"] });
  await caller.wordLists.importWords({ format: "json", text: file.fileText, into: { kind: "existing", id: held.id, mode: "replace" } });
  const after = await caller.wordLists.get({ id: held.id });
  // The control: the import did land on the held list.
  expect(after.entries).toEqual(["delve", "tapestry"]);
  expect(after.description).toBe("My own words.");

  // The same file read as plain lines is phrases and nothing more: its header describes nothing.
  const asLines = await caller.wordLists.importWords({
    format: "text",
    text: file.fileText,
    into: { kind: "new", name: "Lines", effect: WORD_EFFECT_DEFAULT },
  });
  const lines = await caller.wordLists.get({ id: asLines.list.id });
  // The control: the import read the file's lines as its phrases.
  expect(lines.entries.length).toBeGreaterThan(0);
  expect(lines.description).toBeNull();

  // Text with no list file in it describes nothing.
  const plain = await caller.wordLists.importWords({ format: "text", text: "delve\n", into: { kind: "new", name: "Plain", effect: WORD_EFFECT_DEFAULT } });
  expect((await caller.wordLists.get({ id: plain.list.id })).description).toBeNull();
});

test("a backup restore lands a list's description on another box", async () => {
  await using source = await signedInBox();
  const caller = await source.internalCallerFor(source.ownerId);
  await caller.wordLists.create({ name: "Narration", description: FOR_NARRATION, effect: -30, entries: ["delve"] });
  const bundle = await exportLibrary(source, [WORD_LISTS]);

  await using target = await signedInBox();
  const restored = await target.internalCallerFor(target.ownerId);
  expect(await restoreBundleTally(target, bundle)).toMatchObject({ imported: 1, failed: 0 });
  const back = (await restored.wordLists.list()).find((list) => list.name === "Narration");
  expect(back?.description).toBe(FOR_NARRATION);
});
