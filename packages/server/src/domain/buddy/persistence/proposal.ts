// domain/buddy/persistence/proposal — whether a session holds something its user has not approved, read from the
// stored snapshots and one install lookup, with no compile, so the build's end and the proposal list can ask it cheaply. An approval
// takes each applied proposal file out of the session, so a proposal file in the head is one still waiting.
import { isBuddyProposalPath } from "@orb/contracts/buddy";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import type { BuddyDb } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import type { BuddySession } from "../contract/workspace.ts";
import { manifestIdentityOf, storedBundle } from "../substrate/bundle.ts";
import { forkHistory } from "../substrate/fork.ts";
import { sameFiles } from "../substrate/workspace.ts";
import { selectInstalledSnapshot, selectSnapshotFiles, selectSnapshotGraph } from "./workspace.ts";

type HoldsInstall = (slug: string) => Promise<boolean>;

interface SessionHead {
  readonly session: BuddySession;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

// Whether the head's plugin is a change its user has not installed.
async function pluginChangeWaits(db: BuddyDb, ownerUserId: UserId, { session, files }: SessionHead, holdsInstall: HoldsInstall): Promise<boolean> {
  const head = storedBundle(files);
  if (head === undefined) {
    return false;
  }
  // Against what the session last installed, or else what it forked: an untouched fork of an install proposes nothing.
  const installed = await selectInstalledSnapshot(db, ownerUserId, session.id);
  const last = installed ?? forkHistory(await selectSnapshotGraph(db, ownerUserId), session.headSnapshotId)?.base.id;
  if (last === undefined) {
    return true;
  }
  const lastFiles = await selectSnapshotFiles(db, ownerUserId, last);
  const before = storedBundle(lastFiles);
  if (before === undefined || !sameFiles(head, before)) {
    return true;
  }
  // The user removed what the session installed: the unchanged head proposes installing it again.
  const identity = installed === last ? manifestIdentityOf(lastFiles.get(PLUGIN_MANIFEST_ENTRY)) : undefined;
  return identity !== undefined && !(await holdsInstall(identity.id));
}

/** Whether a session's head holds a proposal file, or a plugin change its user has not installed, judged from stored
 *  rows and `holdsInstall`, which answers whether the user still holds an install with that slug. */
export async function holdsProposal(db: BuddyDb, ownerUserId: UserId, session: BuddySession, holdsInstall: HoldsInstall): Promise<boolean> {
  const files = await selectSnapshotFiles(db, ownerUserId, session.headSnapshotId);
  return [...files.keys()].some((path) => isBuddyProposalPath(path)) || (await pluginChangeWaits(db, ownerUserId, { session, files }, holdsInstall));
}

/** What in a session's head waits for its user: each proposal file by path, and the plugin whose change waits, by its
 *  manifest id (the manifest's path when the id does not parse), or `null`. */
export async function pendingApprovals(
  db: BuddyDb,
  ownerUserId: UserId,
  session: BuddySession,
  holdsInstall: HoldsInstall,
): Promise<{ readonly files: readonly string[]; readonly plugin: string | null }> {
  const files = await selectSnapshotFiles(db, ownerUserId, session.headSnapshotId);
  const waits = await pluginChangeWaits(db, ownerUserId, { session, files }, holdsInstall);
  return {
    files: [...files.keys()].filter((path) => isBuddyProposalPath(path)),
    plugin: waits ? (manifestIdentityOf(files.get(PLUGIN_MANIFEST_ENTRY))?.id ?? PLUGIN_MANIFEST_ENTRY) : null,
  };
}
