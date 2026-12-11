// @subject packages/server/src/domain/word-lists/verbs/portability.ts
// @subject packages/server/src/primitives/serde/word-list/index.ts
// The Word lists library's portable file (D358): the backup bundle carries every list and restores it onto another box;
// a list equal to one the owner holds is reused; a file whose name the owner uses for other content lands beside it under
// a free name and never changes the held list. The single-list export door writes the same file, which the one import
// path reads back as JSON. A restore keeps a shipped list's source; a single shared file brings phrases only.
import { PORTABLE_DIRECTORIES } from "@orb/contracts/portability";
import { WORD_EFFECT_BAN, WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import type { WorkloadStatus } from "@orb/contracts/workloads";
import { expect, test } from "@orb/testkit/node";
import { exportLibrary, readLibraryExport, restoreBundleTally, signedInBox } from "@orb/testkit/node/composed";

const WORD_LISTS = "word-lists";
const SUCCEEDED: WorkloadStatus = "succeeded";

test("the bundle carries each list with its source, a restore lands it on another box, and a second restore reuses it", async () => {
  await using source = await signedInBox();
  const caller = await source.internalCallerFor(source.ownerId);
  // The owner's seed gave each box the shipped lists, which travel like any other.
  const shipped = await caller.wordLists.list();
  const [gone] = shipped;
  if (gone?.source === null || gone === undefined) {
    throw new Error("the owner's seed landed no shipped list");
  }
  await caller.wordLists.create({ name: "Slop", effect: WORD_EFFECT_DEFAULT, entries: ["shivers", "ministrations"] });
  await caller.wordLists.create({ name: "Never", effect: WORD_EFFECT_BAN, entries: ["delve"] });

  const exported = await readLibraryExport(source, [WORD_LISTS]);
  expect([...exported.files.keys()].filter((path) => path.startsWith(PORTABLE_DIRECTORIES[WORD_LISTS]))).toHaveLength(shipped.length + 2);
  const bundle = await exportLibrary(source, [WORD_LISTS]);

  await using target = await signedInBox();
  const restored = await target.internalCallerFor(target.ownerId);
  // A held list under the same name with other content keeps its own phrases.
  await restored.wordLists.create({ name: "Slop", effect: WORD_EFFECT_DEFAULT, entries: ["kept"] });
  // A shipped list the target's owner deleted comes back from the bundle, still naming its source and licence.
  const targetGone = (await restored.wordLists.list()).find((list) => list.name === gone.name);
  if (targetGone === undefined) {
    throw new Error("the target owner's seed landed no shipped list");
  }
  await restored.wordLists.remove({ id: targetGone.id });

  expect(await restoreBundleTally(target, bundle)).toMatchObject({ status: SUCCEEDED, imported: 3, inLibrary: shipped.length - 1, failed: 0 });
  const lists = (await restored.wordLists.list()).filter((list) => list.source === null);
  expect(lists.map(({ name, effect, entryCount }) => ({ name, effect, entryCount })).toSorted((a, b) => a.name.localeCompare(b.name))).toEqual([
    { name: "Never", effect: WORD_EFFECT_BAN, entryCount: 1 },
    { name: "Slop", effect: WORD_EFFECT_DEFAULT, entryCount: 1 },
    { name: "Slop 2", effect: WORD_EFFECT_DEFAULT, entryCount: 2 },
  ]);
  const back = (await restored.wordLists.list()).find((list) => list.name === gone.name);
  expect(back).toMatchObject({ source: gone.source, effect: gone.effect, entryCount: gone.entryCount });

  // The same bundle again: every list is already held, so nothing new lands.
  expect(await restoreBundleTally(target, bundle)).toMatchObject({ status: SUCCEEDED, imported: 0, inLibrary: shipped.length + 2, failed: 0 });
  expect(await restored.wordLists.list()).toHaveLength(shipped.length + 3);
});

test("the single-list export writes the file the one import path reads back", async ({ harness }) => {
  const caller = await harness.internalCallerFor(harness.ownerId);
  const list = await caller.wordLists.create({ name: "Slop", effect: -30, entries: ["shivers", "a testament to"] });

  const file = await caller.wordLists.exportList({ id: list.id });
  const landed = await caller.wordLists.importWords({ format: "json", text: file.fileText, into: { kind: "new", name: "Copy", effect: list.effect } });
  expect((await caller.wordLists.get({ id: landed.list.id })).entries).toEqual(list.entries);
});

test("a shared file of a shipped list imports as the user's own list: its phrases land and its source does not", async () => {
  await using box = await signedInBox();
  const caller = await box.internalCallerFor(box.ownerId);
  const shipped = (await caller.wordLists.list()).find((list) => list.source !== null);
  if (shipped === undefined) {
    throw new Error("the owner's seed landed no shipped list");
  }
  const file = await caller.wordLists.exportList({ id: shipped.id });
  // The premise: the shared file names the source, as a hand-edited one could.
  expect(file.fileText).toContain(shipped.source?.url);

  const landed = await caller.wordLists.importWords({
    format: "json",
    text: file.fileText,
    into: { kind: "new", name: "Shared copy", effect: shipped.effect },
  });
  const copy = await caller.wordLists.get({ id: landed.list.id });
  expect(copy.entries).toEqual((await caller.wordLists.get({ id: shipped.id })).entries);
  expect(copy.source).toBeNull();
});
