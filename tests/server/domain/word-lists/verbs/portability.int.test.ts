// @subject packages/server/src/domain/word-lists/verbs/portability.ts
// @subject packages/server/src/primitives/serde/word-list/index.ts
// The Word lists library's portable file (D358): the backup bundle carries every list and restores it onto another box;
// a list equal to one the owner holds is reused; a file whose name the owner uses for other content lands beside it under
// a free name and never changes the held list. The single-list export door writes the same file, which the one import
// path reads back as JSON.
import { PORTABLE_DIRECTORIES } from "@orb/contracts/portability";
import { WORD_EFFECT_BAN, WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import type { WorkloadStatus } from "@orb/contracts/workloads";
import { expect, test } from "@orb/testkit/node";
import { exportLibrary, readLibraryExport, restoreBundleTally, signedInBox } from "@orb/testkit/node/composed";

const WORD_LISTS = "word-lists";
const SUCCEEDED: WorkloadStatus = "succeeded";

test("the bundle carries each list, a restore lands it on another box, and a second restore reuses it", async () => {
  await using source = await signedInBox();
  const caller = await source.internalCallerFor(source.ownerId);
  await caller.wordLists.create({ name: "Slop", effect: WORD_EFFECT_DEFAULT, entries: ["shivers", "ministrations"] });
  await caller.wordLists.create({ name: "Never", effect: WORD_EFFECT_BAN, entries: ["delve"] });

  const exported = await readLibraryExport(source, [WORD_LISTS]);
  expect([...exported.files.keys()].filter((path) => path.startsWith(PORTABLE_DIRECTORIES[WORD_LISTS]))).toHaveLength(2);
  const bundle = await exportLibrary(source, [WORD_LISTS]);

  await using target = await signedInBox();
  const restored = await target.internalCallerFor(target.ownerId);
  // A held list under the same name with other content keeps its own phrases.
  await restored.wordLists.create({ name: "Slop", effect: WORD_EFFECT_DEFAULT, entries: ["kept"] });

  expect(await restoreBundleTally(target, bundle)).toMatchObject({ status: SUCCEEDED, imported: 2, failed: 0 });
  const lists = await restored.wordLists.list();
  expect(lists.map(({ name, effect, entryCount }) => ({ name, effect, entryCount })).toSorted((a, b) => a.name.localeCompare(b.name))).toEqual([
    { name: "Never", effect: WORD_EFFECT_BAN, entryCount: 1 },
    { name: "Slop", effect: WORD_EFFECT_DEFAULT, entryCount: 1 },
    { name: "Slop 2", effect: WORD_EFFECT_DEFAULT, entryCount: 2 },
  ]);

  // The same bundle again: every list is already held, so nothing new lands.
  expect(await restoreBundleTally(target, bundle)).toMatchObject({ status: SUCCEEDED, imported: 0, inLibrary: 2, failed: 0 });
  expect(await restored.wordLists.list()).toHaveLength(3);
});

test("the single-list export writes the file the one import path reads back", async ({ harness }) => {
  const caller = await harness.internalCallerFor(harness.ownerId);
  const list = await caller.wordLists.create({ name: "Slop", effect: -30, entries: ["shivers", "a testament to"] });

  const file = await caller.wordLists.exportList({ id: list.id });
  const landed = await caller.wordLists.importWords({ format: "json", text: file.fileText, into: { kind: "new", name: "Copy", effect: list.effect } });
  expect((await caller.wordLists.get({ id: landed.list.id })).entries).toEqual(list.entries);
});
