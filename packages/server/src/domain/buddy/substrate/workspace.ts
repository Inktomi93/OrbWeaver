// domain/buddy/substrate/workspace — a session's next file map from its head and a run's changes. The workbench checked
// every returned path against its one workspace path rule, so this only folds; nothing here reads or writes a
// database or the host disk.

import { createHash } from "node:crypto";

/** The lowercase hex SHA-256 a blob is stored under. */
export function blobHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The head with the run's writes and removals applied, or `undefined` when the result equals the head. */
export function nextFileMap(
  head: ReadonlyMap<string, Uint8Array>,
  written: ReadonlyMap<string, Uint8Array>,
  removed: readonly string[],
): ReadonlyMap<string, Uint8Array> | undefined {
  const next = new Map(head);
  for (const [path, bytes] of written) {
    next.set(path, bytes);
  }
  for (const path of removed) {
    next.delete(path);
  }
  const headHashes = new Map([...head].map(([path, bytes]) => [path, blobHash(bytes)]));
  const same = next.size === head.size && [...next].every(([path, bytes]) => headHashes.get(path) === blobHash(bytes));
  return same ? undefined : next;
}
