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

/** Whether a session's head holds a proposal file, or a plugin change its user has not installed, judged from stored
 *  rows and `holdsInstall`, which answers whether the user still holds an install with that slug. */
export async function holdsProposal(
  db: BuddyDb,
  ownerUserId: UserId,
  session: BuddySession,
  holdsInstall: (slug: string) => Promise<boolean>,
): Promise<boolean> {
  const files = await selectSnapshotFiles(db, ownerUserId, session.headSnapshotId);
  if ([...files.keys()].some((path) => isBuddyProposalPath(path))) {
    return true;
  }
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
