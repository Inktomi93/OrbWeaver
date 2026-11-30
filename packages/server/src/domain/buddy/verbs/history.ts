// verbs: sessionHistory, snapshotDiff and restoreSnapshot — a session's snapshots read as a git log and the way back to
// one (D365). Every read names the caller's own user id, so another user's session and snapshots read as not found.
//
// A restore only writes a snapshot of files the owner already holds: it moves no grant, installs nothing and answers no
// proposal, so going back never approves what the files it returns once asked for.

import { BUDDY_HISTORY_PAGE_MAX } from "@orb/contracts/buddy";
import { DomainConflictError, DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddySnapshotId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyHistoryEntry } from "../contract/history.ts";
import type { BuddySessionParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import type { BuddySession, BuddySnapshotNode } from "../contract/workspace.ts";
import { selectLatestSessionBuild } from "../persistence/builds.ts";
import type { WorkspaceOwner } from "../persistence/workspace.ts";
import {
  commitSnapshots,
  selectSession,
  selectSnapshotEntries,
  selectSnapshotFiles,
  selectSnapshotGraph,
  selectSnapshotHashes,
} from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { reachableFrom } from "../substrate/fork.ts";
import { countFileChanges, firstParentLine, snapshotFileDiffs } from "../substrate/history-diff.ts";
import type { LiveRuns } from "./agent-tools.ts";

const snapshotNotFound = (id: BuddySnapshotId): DomainNotFoundError => new DomainNotFoundError(notFoundIdRef("buddy_snapshot", id));

interface ReadSession {
  readonly owner: WorkspaceOwner;
  readonly session: BuddySession;
  readonly graph: readonly BuddySnapshotNode[];
  /** Every snapshot the session's head reaches, through first and merge parents. */
  readonly reach: ReadonlySet<BuddySnapshotId>;
}

export function createHistoryVerbs(ctx: BuddyContext, runs: LiveRuns): Pick<BuddyService, "sessionHistory" | "snapshotDiff" | "restoreSnapshot"> {
  const readSession = async ({ principal, sessionId }: BuddySessionParams): Promise<ReadSession> => {
    const ownerUserId = principal.userId;
    const agentUserId = await requireCallerAgent(ctx, ownerUserId);
    const session = await selectSession(ctx.buddyDb, ownerUserId, sessionId);
    if (session === undefined) {
      throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
    }
    const graph = await selectSnapshotGraph(ctx.buddyDb, ownerUserId);
    return { owner: { ownerUserId, agentUserId }, session, graph, reach: new Set(reachableFrom(graph, session.headSnapshotId)) };
  };

  const sessionHistory: BuddyService["sessionHistory"] = async (params) => {
    const { owner, session, graph } = await readSession(params);
    const line = firstParentLine(graph, session.headSnapshotId);
    const start = params.from === undefined ? 0 : line.indexOf(params.from);
    if (params.from !== undefined && start === -1) {
      throw snapshotNotFound(params.from);
    }
    const rows = await selectSnapshotEntries(ctx.buddyDb, owner, line.slice(start, start + BUDDY_HISTORY_PAGE_MAX));
    const hashes = await selectSnapshotHashes(
      ctx.buddyDb,
      owner.ownerUserId,
      rows.flatMap((row) => (row.parentId === null ? [row.id] : [row.id, row.parentId])),
    );
    const entries = rows.map(
      (row): BuddyHistoryEntry => ({
        ...row,
        files: countFileChanges(row.parentId === null ? undefined : hashes.get(row.parentId), hashes.get(row.id) ?? new Map()),
      }),
    );
    return { entries, next: line[start + BUDDY_HISTORY_PAGE_MAX] ?? null };
  };

  const snapshotDiff: BuddyService["snapshotDiff"] = async (params) => {
    const { owner, graph, reach } = await readSession(params);
    const { snapshotId, against } = params;
    for (const id of [snapshotId, ...(against === undefined ? [] : [against])]) {
      if (!reach.has(id)) {
        throw snapshotNotFound(id);
      }
    }
    const baseId = against ?? graph.find((node) => node.id === snapshotId)?.parentId ?? null;
    const [base, head] = await Promise.all([
      baseId === null ? new Map<string, Uint8Array>() : selectSnapshotFiles(ctx.buddyDb, owner.ownerUserId, baseId),
      selectSnapshotFiles(ctx.buddyDb, owner.ownerUserId, snapshotId),
    ]);
    return snapshotFileDiffs(base, head);
  };

  const restoreSnapshot: BuddyService["restoreSnapshot"] = async (params) => {
    const { owner, session, reach } = await readSession(params);
    const { snapshotId } = params;
    if (!reach.has(snapshotId)) {
      throw snapshotNotFound(snapshotId);
    }
    // A loop writes to the head as it runs, so a restore waits for it: a live run, or a build that has begun and not ended.
    const latest = await selectLatestSessionBuild(ctx.buddyDb, { ownerUserId: owner.ownerUserId, branchId: session.id });
    if (runs.has(session.id) || latest?.outcome === null) {
      throw new DomainConflictError(BUDDY_MESSAGES.building);
    }
    const hashes = await selectSnapshotHashes(ctx.buddyDb, owner.ownerUserId, [snapshotId, session.headSnapshotId]);
    const files = hashes.get(snapshotId) ?? new Map<string, string>();
    const { added, changed, removed } = countFileChanges(hashes.get(session.headSnapshotId), files);
    if (added + changed + removed === 0) {
      throw new DomainOperationError(BUDDY_OP_CODES.nothingToRestore, "this session already holds these files");
    }
    const [restored] = await selectSnapshotEntries(ctx.buddyDb, owner, [snapshotId]);
    // A build can start while the reads above wait. One that is live now would write over this restore, so it is refused
    // here, in the same tick the write begins; the head guard catches a build that already moved the head.
    if (runs.has(session.id)) {
      throw new DomainConflictError(BUDDY_MESSAGES.building);
    }
    const id: BuddySnapshotId = ctx.idSource.typeId(ID_PREFIX.buddySnapshot);
    await commitSnapshots(ctx.buddyDb, owner, { id: session.id, from: session.headSnapshotId }, [
      {
        id,
        parentId: session.headSnapshotId,
        message: `restore to ${restored?.message ?? snapshotId}`,
        kind: "restore",
        authorUserId: owner.ownerUserId,
        files,
        // The blobs are the owner's already: a snapshot's files never leave the owner's content store.
        blobs: new Map(),
        at: ctx.now(),
      },
    ]);
    return { snapshotId: id };
  };

  return { sessionHistory, snapshotDiff, restoreSnapshot };
}
