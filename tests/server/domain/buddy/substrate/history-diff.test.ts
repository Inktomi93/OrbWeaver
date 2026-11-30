// @subject packages/server/src/domain/buddy/substrate/history-diff.ts
// The pure half of a session's history view (D365): the session's own line of snapshots, the file counts of one against
// its parent, and the per-file text of a diff, where a file that is not text is marked and carries none.

import type { BuddySnapshotId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { BuddySnapshotNode } from "#server/domain/buddy/contract/workspace.ts";
import { countFileChanges, firstParentLine, snapshotFileDiffs } from "#server/domain/buddy/substrate/history-diff.ts";

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
// 0xFF never appears in UTF-8, so these bytes are not text.
const NOT_TEXT = new Uint8Array([0xff, 0xfe]);

test("a diff lists only the files the sides hold differently, in path order, and marks a file that is not text on either side", () => {
  const base = new Map([
    ["same.txt", encode("same")],
    ["gone.txt", encode("gone")],
    ["edit.txt", encode("before")],
    ["became.bin", encode("was text")],
  ]);
  const head = new Map([
    ["same.txt", encode("same")],
    ["edit.txt", encode("after")],
    ["new.bin", NOT_TEXT],
    ["became.bin", NOT_TEXT],
  ]);

  expect(snapshotFileDiffs(base, head)).toEqual([
    { path: "became.bin", change: "changed", binary: true, base: null, head: null },
    { path: "edit.txt", change: "changed", binary: false, base: "before", head: "after" },
    { path: "gone.txt", change: "removed", binary: false, base: "gone", head: null },
    { path: "new.bin", change: "added", binary: true, base: null, head: null },
  ]);
});

test("a snapshot with no parent counts every file it holds as added; against a parent it counts added, changed and removed", () => {
  const head = new Map([
    ["a", "1"],
    ["b", "2"],
  ]);
  expect(countFileChanges(undefined, head)).toEqual({ added: 2, changed: 0, removed: 0 });
  const parent = new Map([
    ["a", "9"],
    ["c", "3"],
  ]);
  expect(countFileChanges(parent, head)).toEqual({ added: 1, changed: 1, removed: 1 });
});

test("the session's line follows first parents only: a merge's imported side is not a step of it", () => {
  const ids = createSeededIds();
  const id = (): BuddySnapshotId => ids.typeId(ID_PREFIX.buddySnapshot);
  const [root, imported, edit, merge] = [id(), id(), id(), id()];
  const node = (self: BuddySnapshotId, parentId: BuddySnapshotId | null, mergeParentId: BuddySnapshotId | null = null): BuddySnapshotNode => ({
    id: self,
    parentId,
    mergeParentId,
    sourcePluginId: null,
    sourceVersion: null,
  });
  const graph = [node(root, null), node(imported, root), node(edit, root), node(merge, edit, imported)];

  expect(firstParentLine(graph, merge)).toEqual([merge, edit, root]);
  expect(firstParentLine(graph, imported)).toEqual([imported, root]);
});
