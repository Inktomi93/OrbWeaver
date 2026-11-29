// domain/buddy/persistence/proposal — whether a session holds something its user has not approved, read from the
// stored snapshots alone, with no compile, so the build's end and the proposal list can ask it cheaply. An approval
// takes each applied proposal file out of the session, so a proposal file in the head is one still waiting.
import { isBuddyProposalPath } from "@orb/contracts/buddy";
import type { BuddyDb } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import type { BuddySession } from "../contract/workspace.ts";
import { storedBundle } from "../substrate/bundle.ts";
import { forkHistory } from "../substrate/fork.ts";
import { sameFiles } from "../substrate/workspace.ts";
import { selectInstalledSnapshot, selectSnapshotFiles, selectSnapshotGraph } from "./workspace.ts";

/** Whether a session's head holds a proposal file, or a plugin change its user has not installed, judged from stored
 *  rows alone. */
export async function holdsProposal(db: BuddyDb, ownerUserId: UserId, session: BuddySession): Promise<boolean> {
  const files = await selectSnapshotFiles(db, ownerUserId, session.headSnapshotId);
  if ([...files.keys()].some((path) => isBuddyProposalPath(path))) {
    return true;
  }
  const head = storedBundle(files);
  if (head === undefined) {
    return false;
  }
  // Against what the session last installed, or else what it forked: an untouched fork of an install proposes nothing.
  const last =
    (await selectInstalledSnapshot(db, ownerUserId, session.id)) ?? forkHistory(await selectSnapshotGraph(db, ownerUserId), session.headSnapshotId)?.base.id;
  if (last === undefined) {
    return true;
  }
  const before = storedBundle(await selectSnapshotFiles(db, ownerUserId, last));
  return before === undefined || !sameFiles(head, before);
}
