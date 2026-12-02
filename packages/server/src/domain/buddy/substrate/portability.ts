// domain/buddy/substrate/portability — the pure half of a buddy backup (D362): which snapshots a session part carries,
// in the order a restore can insert them, and whether a session part a restore received is whole. Nothing here reads
// or writes a database.
//
// SECURITY: a backup file is untrusted input even when it is the owner's own. A session part is refused unless every
// parent and head it names is inside it, every blob matches the hash its snapshots name it by, and every snapshot's
// files meet the workspace rule a run's seed meets, so a restore can never store a tree the next run would refuse or a
// blob whose bytes are not what its hash says.

import type { BuddySnapshotId } from "@orb/kit/ids";
import { workspaceFilesRefusal } from "@orb/workbench";
import type { PortableBuddyAgent, PortableBuddySession } from "#primitives/serde/buddy";
import type { BuddySnapshotNode } from "../contract/workspace.ts";
import { blobHash } from "./workspace.ts";

/** Every snapshot `roots` reach through first and merge parents, each after its parents. */
export function snapshotClosure(graph: readonly BuddySnapshotNode[], roots: readonly BuddySnapshotId[]): readonly BuddySnapshotNode[] {
  const byId = new Map(graph.map((node) => [node.id, node]));
  const ordered: BuddySnapshotNode[] = [];
  const done = new Set<BuddySnapshotId>();
  const visit = (id: BuddySnapshotId): void => {
    const node = byId.get(id);
    if (node === undefined || done.has(id)) {
      return;
    }
    // Marked before its parents are visited: a cycle the writer never makes ends here instead of looping.
    done.add(id);
    for (const parent of [node.parentId, node.mergeParentId]) {
      if (parent !== null) {
        visit(parent);
      }
    }
    ordered.push(node);
  };
  for (const root of roots) {
    visit(root);
  }
  return ordered;
}

// The snapshots in the order the file lists them, each after its parents, and the head and installed pointer among them.
function graphRefusal(part: PortableBuddySession): string | undefined {
  const known = new Set<BuddySnapshotId>();
  for (const snapshot of part.snapshots) {
    if (known.has(snapshot.id)) {
      return `snapshot ${snapshot.id} appears twice`;
    }
    if ([snapshot.parentId, snapshot.mergeParentId].some((parent) => parent !== null && !known.has(parent))) {
      return `snapshot ${snapshot.id} names a parent the file does not hold before it`;
    }
    known.add(snapshot.id);
  }
  const { headSnapshotId, installedSnapshotId } = part.branch;
  if (!known.has(headSnapshotId)) {
    return `the session's head ${headSnapshotId} is not among the snapshots the file holds`;
  }
  return installedSnapshotId === null || known.has(installedSnapshotId)
    ? undefined
    : `the session's installed snapshot ${installedSnapshotId} is not among the snapshots the file holds`;
}

// The blobs by hash, or why a blob cannot be what its hash names.
function blobsOf(part: PortableBuddySession): ReadonlyMap<string, Uint8Array> | string {
  const blobs = new Map<string, Uint8Array>();
  for (const blob of part.blobs) {
    if (blobs.has(blob.hash)) {
      return `blob ${blob.hash} appears twice`;
    }
    if (blobHash(blob.bytes) !== blob.hash) {
      return `blob ${blob.hash} does not hold the bytes its hash names`;
    }
    blobs.set(blob.hash, blob.bytes);
  }
  return blobs;
}

function filesRefusal(part: PortableBuddySession, blobs: ReadonlyMap<string, Uint8Array>): string | undefined {
  for (const snapshot of part.snapshots) {
    const files = new Map<string, Uint8Array>();
    for (const [path, hash] of Object.entries(snapshot.files)) {
      const bytes = blobs.get(hash);
      if (bytes === undefined) {
        return `snapshot ${snapshot.id} names a blob the file does not hold for ${JSON.stringify(path)}`;
      }
      files.set(path, bytes);
    }
    const refusal = workspaceFilesRefusal(files);
    if (refusal !== undefined) {
      return `snapshot ${snapshot.id} holds ${refusal}`;
    }
  }
  return undefined;
}

/** Why `part` cannot be restored, or `undefined` when it is whole. Loop entry bodies are the verb's check. */
export function sessionPartRefusal(part: PortableBuddySession): string | undefined {
  const graph = graphRefusal(part);
  if (graph !== undefined) {
    return graph;
  }
  const blobs = blobsOf(part);
  if (typeof blobs === "string") {
    return blobs;
  }
  const files = filesRefusal(part, blobs);
  if (files !== undefined) {
    return files;
  }
  const duplicate = firstDuplicate([
    ...part.builds.map((build) => build.workloadId),
    ...part.logs.map((log) => log.id),
    ...part.entries.map((entry) => String(entry.seq)),
  ]);
  if (duplicate !== undefined) {
    return `${duplicate} appears twice`;
  }
  // A session holds one build per ordinal (`buddy_builds_branch_ordinal_unique`); refused here, never by the insert.
  const ordinal = firstDuplicate(part.builds.map((build) => String(build.ordinal)));
  if (ordinal !== undefined) {
    return `build ordinal ${ordinal} appears twice`;
  }
  // A build's outcome and its end are both or neither (`buddy_builds_ended_check`); refused here, so a crafted part
  // reads as a refused backup rather than a failed query out of the insert.
  const unpaired = part.builds.find((build) => (build.outcome === null) !== (build.endedAt === null));
  if (unpaired !== undefined) {
    return unpaired.outcome === null ? `build ${unpaired.workloadId} has an end and no outcome` : `build ${unpaired.workloadId} has an outcome and no end`;
  }
  return memoryCallsRefusal(part);
}

// A memory call marks the last loop entry its extraction read, so it names one of the part's own entries, once.
function memoryCallsRefusal(part: PortableBuddySession): string | undefined {
  const through = firstDuplicate(part.memoryCalls.map((call) => String(call.throughSeq)));
  if (through !== undefined) {
    return `memory call through entry ${through} appears twice`;
  }
  const last = Math.max(0, ...part.entries.map((entry) => entry.seq));
  const past = part.memoryCalls.find((call) => call.throughSeq > last);
  if (past !== undefined) {
    return `memory call through entry ${String(past.throughSeq)} reads past the session's record`;
  }
  const held = new Set(part.entries.map((entry) => entry.seq));
  const absent = part.memoryCalls.find((call) => !held.has(call.throughSeq));
  return absent === undefined ? undefined : `memory call through entry ${String(absent.throughSeq)} names no entry the session holds`;
}

/** Why an agent part's owner-wide rows cannot be restored as they stand, or `undefined`. Draft values and chat bodies are
 *  the verb's checks: each needs a reader the verb holds. */
export function agentPartRefusal(part: PortableBuddyAgent): string | undefined {
  const draft = firstDuplicate(part.drafts.map((row) => row.id));
  if (draft !== undefined) {
    return `draft ${draft} appears twice`;
  }
  const entry = firstDuplicate(part.chatEntries.map((row) => String(row.seq)));
  if (entry !== undefined) {
    return `chat entry ${entry} appears twice`;
  }
  const memory = firstDuplicate(part.memories.map((row) => row.id));
  if (memory !== undefined) {
    return `fact ${memory} appears twice`;
  }
  // The owner holds one fact per kind and text (`buddy_memories_owner_fact_unique`). Named by id, so a refusal never
  // echoes a fact's text.
  const keys = part.memories.map((row) => JSON.stringify([row.kind, row.text]));
  const repeat = part.memories.find((_row, index) => keys.indexOf(keys[index] ?? "") !== index);
  return repeat === undefined ? undefined : `fact ${repeat.id} repeats another fact's kind and text`;
}

function firstDuplicate(keys: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) {
      return key;
    }
    seen.add(key);
  }
  return undefined;
}
