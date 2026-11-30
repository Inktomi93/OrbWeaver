// domain/buddy/substrate/history-diff — the pure half of a session's history view (D365): the line of snapshots a head
// follows, how many files one changed against its parent, and the text of each file two snapshots hold differently.
// Nothing here reads or writes a database.

import type { BuddySnapshotId } from "@orb/kit/ids";
import type { BuddyHistoryFiles, BuddySnapshotFileDiff } from "../contract/history.ts";
import type { BuddySnapshotNode } from "../contract/workspace.ts";
import { blobHash } from "./workspace.ts";

type Files = ReadonlyMap<string, Uint8Array>;

/** The session's own line: `headId` and its first parents, newest first. A merge's second parent is the import it
 *  merged, which the merge entry names, so it is not a step of the line. */
export function firstParentLine(graph: readonly BuddySnapshotNode[], headId: BuddySnapshotId): readonly BuddySnapshotId[] {
  const byId = new Map(graph.map((node) => [node.id, node]));
  const line: BuddySnapshotId[] = [];
  for (let at = byId.get(headId); at !== undefined && !line.includes(at.id); at = at.parentId === null ? undefined : byId.get(at.parentId)) {
    line.push(at.id);
  }
  return line;
}

/** How many files `head` added, changed and removed against `parent`; a snapshot with no parent adds all of its. */
export function countFileChanges(parent: ReadonlyMap<string, string> | undefined, head: ReadonlyMap<string, string>): BuddyHistoryFiles {
  const before = parent ?? new Map<string, string>();
  const added = [...head.keys()].filter((path) => !before.has(path)).length;
  const removed = [...before.keys()].filter((path) => !head.has(path)).length;
  const changed = [...head].filter(([path, hash]) => before.has(path) && before.get(path) !== hash).length;
  return { added, changed, removed };
}

const TEXT = new TextDecoder("utf-8", { fatal: true });

const textOf = (bytes: Uint8Array | undefined): string | null => (bytes === undefined ? null : TEXT.decode(bytes));

function changeOf(before: Uint8Array | undefined, after: Uint8Array | undefined): BuddySnapshotFileDiff["change"] {
  if (before === undefined) {
    return "added";
  }
  return after === undefined ? "removed" : "changed";
}

/** Every file the two sides hold differently, in path order, each with its text on both sides. A file either side holds
 *  as bytes that are not text is marked `binary` and carries no text. */
export function snapshotFileDiffs(base: Files, head: Files): readonly BuddySnapshotFileDiff[] {
  const paths = [...new Set([...base.keys(), ...head.keys()])].toSorted();
  return paths.flatMap((path): readonly BuddySnapshotFileDiff[] => {
    const before = base.get(path);
    const after = head.get(path);
    if (before !== undefined && after !== undefined && blobHash(before) === blobHash(after)) {
      return [];
    }
    const change = changeOf(before, after);
    try {
      return [{ path, change, binary: false, base: textOf(before), head: textOf(after) }];
    } catch {
      return [{ path, change, binary: true, base: null, head: null }];
    }
  });
}
