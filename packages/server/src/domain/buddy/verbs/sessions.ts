// verbs: startSession, listSessions, deleteSession and sessionFiles — a session is a branch in the buddy database (D365). Each verb
// acts for its caller's own buddy only: the branch read and delete both name the caller's user id, so another user's
// session reads as not found, whatever the caller's role.

import { isConstraintViolation } from "@orb/db/query";
import { DomainConflictError, DomainNotFoundError, notFoundIdRef } from "@orb/kit/errors";
import { ID_PREFIX } from "@orb/kit/ids";
import type { BuddySessionFile } from "../contract/pane.ts";
import type { BuddySessionParams, ListBuddySessionsParams, StartBuddySessionParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import type { BuddySession, StartNamedSession } from "../contract/workspace.ts";
import { deleteSessionBranch, insertSession, selectSession, selectSessions, selectSnapshotFileSizes } from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";

export function createStartNamedSession(ctx: BuddyContext): StartNamedSession {
  return async (owner, name, root) => {
    const at = ctx.now();
    const session: BuddySession = {
      id: ctx.idSource.typeId(ID_PREFIX.buddyBranch),
      name,
      headSnapshotId: ctx.idSource.typeId(ID_PREFIX.buddySnapshot),
      createdAt: at,
      updatedAt: at,
    };
    try {
      await insertSession(ctx.buddyDb, owner, { branchId: session.id, name, rootId: session.headSnapshotId, at }, root);
    } catch (err) {
      if (isConstraintViolation(err)?.kind === "unique") {
        const taken = new DomainConflictError(`you already have a session named ${JSON.stringify(name)}`);
        taken.cause = err;
        throw taken;
      }
      throw err;
    }
    return session;
  };
}

export function createSessionVerbs(
  ctx: BuddyContext,
  startNamedSession: StartNamedSession,
): Pick<BuddyService, "startSession" | "listSessions" | "deleteSession" | "sessionFiles"> {
  return {
    startSession: async ({ principal, name }: StartBuddySessionParams): Promise<BuddySession> => {
      const ownerUserId = principal.userId;
      const agentUserId = await requireCallerAgent(ctx, ownerUserId);
      return await startNamedSession({ ownerUserId, agentUserId }, name);
    },
    listSessions: async ({ principal }: ListBuddySessionsParams): Promise<readonly BuddySession[]> => {
      await requireCallerAgent(ctx, principal.userId);
      return await selectSessions(ctx.buddyDb, principal.userId);
    },
    deleteSession: async ({ principal, sessionId }: BuddySessionParams): Promise<void> => {
      await requireCallerAgent(ctx, principal.userId);
      if (!(await deleteSessionBranch(ctx.buddyDb, principal.userId, sessionId))) {
        throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
      }
    },
    sessionFiles: async ({ principal, sessionId }: BuddySessionParams): Promise<readonly BuddySessionFile[]> => {
      await requireCallerAgent(ctx, principal.userId);
      const session = await selectSession(ctx.buddyDb, principal.userId, sessionId);
      if (session === undefined) {
        throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
      }
      return await selectSnapshotFileSizes(ctx.buddyDb, principal.userId, session.headSnapshotId);
    },
  };
}
