// verb: runWorkbench — one bash script in the workbench for the caller's buddy, on one of the caller's sessions.
// `/work` is seeded from the session's head snapshot. The script's `git commit` records snapshots on the session's
// branch as it runs, and a finished run whose /work still differs from the head commits once more, so a run ends in
// one snapshot past its last commit at most. A stopped run (deadline, heap, crash) commits nothing at its end.
//
// SECURITY: every host command the script reaches asks `canAgent` over a standing read at that moment (D60, D363).
// The `js` command runs in a plugin guest with no grants, chat or host bridge; the human, never the agent, is the
// owner whose share of the broker's Workers it draws on (D349), because the agent holds no share of its own. The
// child process never reaches either database: the host reads the seed and writes every commit. The /sdk, /skills and
// /examples mounts are read-only in the child, and only /work's changes come back, so a run never commits them.

import { DomainNotFoundError, notFoundIdRef } from "@orb/kit/errors";
import type { WorkbenchRunResult } from "@orb/workbench";
import { runWorkbench } from "@orb/workbench";
import type { RunBuddyWorkbenchParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { selectAgentGrants } from "../persistence/grants.ts";
import { selectSession, selectSnapshotFiles, sessionStore } from "../persistence/workspace.ts";
import { readAgentStanding, requireCallerAgent } from "../substrate/agent.ts";
import { createSessionHistory } from "../substrate/history.ts";
import { applyChanges } from "../substrate/workspace.ts";

// The commit message a run's closing snapshot carries until the loop writes its own.
const RUN_COMMIT_MESSAGE = "workbench run";

export function createRunWorkbench(ctx: BuddyContext): BuddyService["runWorkbench"] {
  return async ({ principal, sessionId, script }: RunBuddyWorkbenchParams): Promise<WorkbenchRunResult> => {
    const ownerUserId = principal.userId;
    const agentUserId = await requireCallerAgent(ctx, ownerUserId);
    const session = await selectSession(ctx.buddyDb, ownerUserId, sessionId);
    if (session === undefined) {
      throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
    }
    const seed = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId);
    const history = createSessionHistory(ctx, sessionStore(ctx.buddyDb, { ownerUserId, agentUserId }, session.id), agentUserId, { session, files: seed });
    const result = await runWorkbench({
      principal: agentUserId,
      grants: async (agent, action) => ctx.canAgent(await readAgentStanding(ctx, agent, ownerUserId, selectAgentGrants(ctx.db, agent)), action),
      runGuestScript: (code) => ctx.runScript({ code, owner: ownerUserId }),
      git: history.git,
      work: seed,
      mounts: await ctx.readMounts(),
      script,
    });
    if (result.kind === "finished") {
      await history.commitIfChanged(applyChanges(seed, result.changes.written, result.changes.removed), RUN_COMMIT_MESSAGE);
    }
    return result;
  };
}
