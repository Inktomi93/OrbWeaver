// domain/buddy/substrate/workspace — file maps for one session: a run's changes folded onto its seed, the comparison
// that decides whether a commit holds anything, and the familiar's reading of a workspace-cap refusal. The workbench
// checked every returned path against its one workspace path rule, so this only folds; nothing here reads or writes a
// database or the host disk.

import { createHash } from "node:crypto";
import { DomainOperationError } from "@orb/kit/errors";
import { BUDDY_OP_CODES } from "../contract/errors.ts";

/** The refusal a write past one of the workspace caps threw, as the familiar reads it, or `undefined` for any other
 *  error. */
export function workspaceFullRefusal(error: unknown): string | undefined {
  return error instanceof DomainOperationError && error.code === BUDDY_OP_CODES.workspaceFull ? error.message : undefined;
}

/** The lowercase hex SHA-256 a blob is stored under. */
export function blobHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The seed with the run's writes and removals applied: /work as the run left it. */
export function applyChanges(
  seed: ReadonlyMap<string, Uint8Array>,
  written: ReadonlyMap<string, Uint8Array>,
  removed: readonly string[],
): ReadonlyMap<string, Uint8Array> {
  const next = new Map(seed);
  for (const [path, bytes] of written) {
    next.set(path, bytes);
  }
  for (const path of removed) {
    next.delete(path);
  }
  return next;
}

/** Whether two file maps hold the same paths with the same bytes. */
export function sameFiles(a: ReadonlyMap<string, Uint8Array>, b: ReadonlyMap<string, Uint8Array>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const [path, bytes] of a) {
    const other = b.get(path);
    if (other === undefined || blobHash(other) !== blobHash(bytes)) {
      return false;
    }
  }
  return true;
}
