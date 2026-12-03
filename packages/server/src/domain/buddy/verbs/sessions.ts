// verbs: startSession, listSessions, deleteSession and sessionFiles — a session is a branch in the buddy database (D365). Each verb
// acts for its caller's own buddy only: the branch read and delete both name the caller's user id, so another user's
// session reads as not found, whatever the caller's role.

import type { BuddyExample } from "@orb/contracts/buddy";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import { isConstraintViolation } from "@orb/db/query";
import { DomainConflictError, DomainNotFoundError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddySnapshotId, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { BUDDY_MESSAGES } from "../contract/errors.ts";
import type { BuddyForkOrigin, BuddyListedSession } from "../contract/fork.ts";
import type { BuddySessionFile } from "../contract/pane.ts";
import type { BuddySessionParams, ListBuddySessionsParams, StartBuddySessionParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import type { BuddySession, BuddySnapshotNode, StartNamedSession } from "../contract/workspace.ts";
import { sessionWaits } from "../persistence/loop.ts";
import {
  deleteSessionBranch,
  insertSession,
  selectSession,
  selectSessions,
  selectSnapshotFile,
  selectSnapshotFileSizes,
  selectSnapshotGraph,
} from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { manifestNameOf } from "../substrate/bundle.ts";
import { forkHistory } from "../substrate/fork.ts";
import type { LiveRuns } from "./agent-tools.ts";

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

// The source of the newest import a session's head reaches, or `null` when it reaches none. A fork reads its source by
// name from the manifest its import snapshot stored, so a source the user has since uninstalled still reads by name.
// Both reads run under the caller's own user id.
async function forkOriginOf(
  ctx: BuddyContext,
  ownerUserId: UserId,
  graph: readonly BuddySnapshotNode[],
  headId: BuddySnapshotId,
): Promise<BuddyForkOrigin | null> {
  const history = forkHistory(graph, headId);
  if (history === undefined) {
    return null;
  }
  const { id, sourcePluginId, sourceVersion } = history.base;
  const sourceName = manifestNameOf(await selectSnapshotFile(ctx.buddyDb, ownerUserId, id, PLUGIN_MANIFEST_ENTRY));
  // An import whose manifest names nothing has no source to name, so the list reports no fork for it.
  return sourceName === undefined ? null : { sourceKind: sourcePluginId === null ? "showcase" : "install", sourceName, version: sourceVersion };
}

// Every shipped showcase plugin, named by its authored manifest, in the order the build ships them.
async function exampleList(ctx: BuddyContext): Promise<readonly BuddyExample[]> {
  const listed = await Promise.all(
    ctx.showcaseSlugs.map(async (slug): Promise<BuddyExample> => {
      const files = await ctx.readShowcaseSource(slug);
      return { slug, name: manifestNameOf(files?.get(PLUGIN_MANIFEST_ENTRY)) ?? slug };
    }),
  );
  return listed;
}

export function createSessionVerbs(
  ctx: BuddyContext,
  startNamedSession: StartNamedSession,
  runs: LiveRuns,
): Pick<BuddyService, "startSession" | "listSessions" | "examples" | "deleteSession" | "sessionFiles"> {
  return {
    startSession: async ({ principal, name }: StartBuddySessionParams): Promise<BuddySession> => {
      const ownerUserId = principal.userId;
      const agentUserId = await requireCallerAgent(ctx, ownerUserId);
      return await startNamedSession({ ownerUserId, agentUserId }, name);
    },
    listSessions: async ({ principal }: ListBuddySessionsParams): Promise<readonly BuddyListedSession[]> => {
      await requireCallerAgent(ctx, principal.userId);
      const sessions = await selectSessions(ctx.buddyDb, principal.userId);
      const graph = await selectSnapshotGraph(ctx.buddyDb, principal.userId);
      return await Promise.all(
        sessions.map(async (session) => ({
          ...session,
          fork: await forkOriginOf(ctx, principal.userId, graph, session.headSnapshotId),
          asking: await sessionWaits(ctx.buddyDb, runs, { ownerUserId: principal.userId, branchId: session.id }),
        })),
      );
    },
    examples: async ({ principal }: ListBuddySessionsParams): Promise<readonly BuddyExample[]> => {
      await requireCallerAgent(ctx, principal.userId);
      return await exampleList(ctx);
    },
    deleteSession: async ({ principal, sessionId }: BuddySessionParams): Promise<void> => {
      await requireCallerAgent(ctx, principal.userId);
      // The session must be the caller's before a live build can be reported in it: another user's branch reads as
      // absent whatever is running on it, and a conflict would confirm the id names a live build.
      if ((await selectSession(ctx.buddyDb, principal.userId, sessionId)) === undefined) {
        throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
      }
      // A live build still commits onto its branch as it ends; deleting the branch first leaves that commit no home.
      if (runs.has(sessionId)) {
        throw new DomainConflictError(BUDDY_MESSAGES.building);
      }
      await deleteSessionBranch(ctx.buddyDb, principal.userId, sessionId);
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
