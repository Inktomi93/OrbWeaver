// verb: runWorkbench — one bash script in the workbench for the caller's buddy, on one of the caller's sessions.
// `/work` is seeded from the session's head snapshot, and a finished run that changed a file commits one snapshot on
// the session's branch. A stopped run (deadline, heap, crash) commits nothing, so the head stays where it was.
//
// SECURITY: every host command the script reaches asks `canAgent` over a standing read at that moment (D60, D363).
// The `js` command runs in a plugin guest with no grants, chat or host bridge; the human, never the agent, is the
// owner whose share of the broker's Workers it draws on (D349), because the agent holds no share of its own. The
// Worker never reaches either database: the host reads the seed and writes the commit.

import { DomainNotFoundError, notFoundIdRef } from "@orb/kit/errors";
import { ID_PREFIX } from "@orb/kit/ids";
import type { WorkbenchRunResult } from "@orb/workbench";
import { runWorkbench } from "@orb/workbench";
import type { RunBuddyWorkbenchParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { selectAgentGrants } from "../persistence/grants.ts";
import { commitSnapshot, selectSession, selectSnapshotFiles } from "../persistence/workspace.ts";
import { readAgentStanding, requireCallerAgent } from "../substrate/agent.ts";
import { blobHash, nextFileMap } from "../substrate/workspace.ts";

// The commit message a run's snapshot carries until the loop writes its own.
const RUN_COMMIT_MESSAGE = "workbench run";

export function createRunWorkbench(ctx: BuddyContext): BuddyService["runWorkbench"] {
  return async ({ principal, sessionId, script }: RunBuddyWorkbenchParams): Promise<WorkbenchRunResult> => {
    const ownerUserId = principal.userId;
    const agentUserId = await requireCallerAgent(ctx, ownerUserId);
    const session = await selectSession(ctx.buddyDb, ownerUserId, sessionId);
    if (session === undefined) {
      throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
    }
    const head = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId);
    const empty: ReadonlyMap<string, Uint8Array> = new Map();
    const result = await runWorkbench({
      principal: agentUserId,
      grants: async (agent, action) => ctx.canAgent(await readAgentStanding(ctx, agent, ownerUserId, selectAgentGrants(ctx.db, agent)), action),
      runGuestScript: (code) => ctx.runScript({ code, owner: ownerUserId }),
      work: head,
      mounts: { sdk: empty, skills: empty, examples: empty },
      script,
    });
    if (result.kind !== "finished") {
      return result;
    }
    const next = nextFileMap(head, result.changes.written, result.changes.removed);
    if (next !== undefined) {
      const entries = [...next].map(([path, bytes]) => ({ path, bytes, hash: blobHash(bytes) }));
      await commitSnapshot(ctx.buddyDb, { ownerUserId, agentUserId }, sessionId, {
        id: ctx.idSource.typeId(ID_PREFIX.buddySnapshot),
        parentId: session.headSnapshotId,
        message: RUN_COMMIT_MESSAGE,
        authorUserId: agentUserId,
        files: new Map(entries.map(({ path, hash }) => [path, hash])),
        blobs: new Map(entries.map(({ hash, bytes }) => [hash, bytes])),
        at: ctx.now(),
      });
    }
    return result;
  };
}
