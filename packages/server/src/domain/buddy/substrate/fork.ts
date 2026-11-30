// domain/buddy/substrate/fork — the pure half of a fork (D365): the snapshot write an import becomes, the base a merge
// starts from, and the file-level three-way merge. Nothing here reads or writes a database.
//
// SECURITY: every file set a fork or a merge stores passes `workspaceFilesRefusal`, the path, count and byte rule a
// workbench run's seed and changes meet, so an upstream bundle or source tree can never store a path or a size the
// next run would refuse.

import { createHash } from "node:crypto";
import type { BuddyMergeChoice } from "@orb/contracts/buddy";
import { DomainOperationError } from "@orb/kit/errors";
import type { BuddySnapshotId } from "@orb/kit/ids";
import { workspaceFilesRefusal } from "@orb/workbench";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyConflictFile } from "../contract/fork.ts";
import type { BuddySnapshotNode, BuddySnapshotWrite } from "../contract/workspace.ts";
import { blobHash } from "./workspace.ts";

type Files = ReadonlyMap<string, Uint8Array>;

/** The file and blob maps of a snapshot that holds `files`, after the workspace rule admits them. */
export function admittedFiles(files: Files, what: string): Pick<BuddySnapshotWrite, "files" | "blobs"> {
  const refusal = workspaceFilesRefusal(files);
  if (refusal !== undefined) {
    throw new DomainOperationError(BUDDY_OP_CODES.importRefused, `${what} cannot become a session: it holds ${refusal}`);
  }
  const entries = [...files].map(([path, bytes]) => ({ path, bytes, hash: blobHash(bytes) }));
  return { files: new Map(entries.map(({ path, hash }) => [path, hash])), blobs: new Map(entries.map(({ hash, bytes }) => [hash, bytes])) };
}

/** The hex SHA-256 over a file map's sorted path and blob-hash list: one upstream's identity, whatever its version says. */
export function filesDigest(hashes: ReadonlyMap<string, string>): string {
  const lines = [...hashes.keys()].toSorted().map((path) => `${path}\0${hashes.get(path) ?? ""}\n`);
  return createHash("sha256").update(lines.join("")).digest("hex");
}

/** What a session's head reaches of the snapshot graph. */
interface ForkHistory {
  /** The newest import the head reaches: the base of the next merge. */
  readonly base: BuddySnapshotNode & { readonly sourceVersion: string };
  /** Every snapshot the head reaches through first and merge parents, itself included. */
  readonly reachable: readonly BuddySnapshotId[];
}

/**
 * The base and the reachable snapshots of a session's head, or `undefined` when the head reaches no import.
 * @remarks Each upstream import's first parent is the import it followed, so the imports form one chain, and the
 * newest is the one no other reachable import descends from. Stamps cannot order them: two land in one millisecond.
 */
export function forkHistory(graph: readonly BuddySnapshotNode[], headId: BuddySnapshotId): ForkHistory | undefined {
  const seen = new Set(reachableFrom(graph, headId));
  const imports = graph.flatMap(({ sourceVersion, ...node }) => (sourceVersion !== null && seen.has(node.id) ? [{ ...node, sourceVersion }] : []));
  const followed = new Set(imports.map((node) => node.parentId));
  const base = imports.find((node) => !followed.has(node.id));
  return base === undefined ? undefined : { base, reachable: [...seen] };
}

/** Every snapshot `headId` reaches through first and merge parents, itself included. */
export function reachableFrom(graph: readonly BuddySnapshotNode[], headId: BuddySnapshotId): readonly BuddySnapshotId[] {
  const byId = new Map(graph.map((node) => [node.id, node]));
  const seen = new Set<BuddySnapshotId>();
  const pending: BuddySnapshotId[] = [headId];
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    const node = byId.get(id);
    if (node === undefined || seen.has(id)) {
      continue;
    }
    seen.add(id);
    pending.push(...[node.parentId, node.mergeParentId].filter((parent) => parent !== null));
  }
  return [...seen];
}

const sameBytes = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean =>
  a === undefined || b === undefined ? a === b : blobHash(a) === blobHash(b);

interface ThreeWay {
  /** Every path that merged by itself, with its bytes; a path one side removed is absent. */
  readonly merged: Files;
  /** The paths changed on both sides, differently, in path order. */
  readonly conflicts: readonly string[];
}

/** A file-level three-way merge: a file changed on one side takes that side, and one changed on both is a conflict. */
export function threeWay(base: Files, ours: Files, theirs: Files): ThreeWay {
  const merged = new Map<string, Uint8Array>();
  const conflicts: string[] = [];
  const paths = new Set([...base.keys(), ...ours.keys(), ...theirs.keys()]);
  for (const path of [...paths].toSorted()) {
    const [was, mine, upstream] = [base.get(path), ours.get(path), theirs.get(path)];
    if (!(sameBytes(mine, upstream) || sameBytes(upstream, was) || sameBytes(mine, was))) {
      conflicts.push(path);
      continue;
    }
    const pick = sameBytes(mine, was) ? upstream : mine;
    if (pick !== undefined) {
      merged.set(path, pick);
    }
  }
  return { merged, conflicts };
}

const TEXT = new TextDecoder("utf-8", { fatal: true });

/** One conflicted file's three sides as the user reads them: each side's text, or `binary` when any side is not text. */
export function conflictFile(
  path: string,
  sides: { readonly base: Uint8Array | undefined; readonly ours: Uint8Array | undefined; readonly theirs: Uint8Array | undefined },
): BuddyConflictFile {
  try {
    const read = (bytes: Uint8Array | undefined): string | null => (bytes === undefined ? null : TEXT.decode(bytes));
    return { path, binary: false, base: read(sides.base), ours: read(sides.ours), theirs: read(sides.theirs) };
  } catch {
    return { path, binary: true, base: null, ours: null, theirs: null };
  }
}

function text(bytes: Uint8Array | undefined, path: string): string {
  if (bytes === undefined) {
    return "";
  }
  try {
    const decoded = TEXT.decode(bytes);
    return decoded === "" || decoded.endsWith("\n") ? decoded : `${decoded}\n`;
  } catch (err) {
    const binary = new DomainOperationError(BUDDY_OP_CODES.handOffBinary, `${path} is not text, so keep yours or take upstream's`);
    binary.cause = err;
    throw binary;
  }
}

/** One conflicted file as the user settled it: its bytes, or `undefined` when the chosen side removed it. */
export function settled(
  choice: BuddyMergeChoice,
  path: string,
  sides: { readonly base: Uint8Array | undefined; readonly ours: Uint8Array | undefined; readonly theirs: Uint8Array | undefined },
  labels: { readonly base: string; readonly theirs: string },
): Uint8Array | undefined {
  switch (choice) {
    case "keep-theirs":
      return sides.ours;
    case "take-upstream":
      return sides.theirs;
    case "hand-to-buddy":
      // The diff3 layout git writes, so a model reads it as an ordinary conflict.
      return new TextEncoder().encode(
        `<<<<<<< yours\n${text(sides.ours, path)}||||||| ${labels.base}\n${text(sides.base, path)}=======\n${text(sides.theirs, path)}>>>>>>> ${labels.theirs}\n`,
      );
  }
}
