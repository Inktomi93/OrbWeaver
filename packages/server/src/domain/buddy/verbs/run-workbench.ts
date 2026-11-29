// verb: runWorkbench — one bash script in the workbench for the caller's buddy, on one of the caller's sessions.
// `/work` is seeded from the session's head snapshot. The script's `git commit` records snapshots on the session's
// branch as it runs, and a finished run whose /work still differs from the head commits once more, so a run ends in
// one snapshot past its last commit at most. A stopped run (deadline, heap, crash) commits nothing at its end.
//
// SECURITY: every host command the script reaches asks `canAgent` over a standing read at that moment (D60, D363).
// The `js` command runs in a plugin guest with no grants, chat or host bridge, as its own pool owner, the agent
// principal: D349 then holds the buddy to all but one of the broker's Workers while its user's plugins run, so a build
// never starves them. A run asks one host command at a time, so a build holds at most one Worker. The
// child process never reaches either database: the host reads the seed and writes every commit. The /sdk, /skills and
// /examples mounts are read-only in the child, and only /work's changes come back, so a run never commits them.
//
// Each finished run's full output is logged on the session (D366); the model's copy is the workbench's compressed one,
// and `logs <id>` reads a log of this session only, so another user's or another session's id reads as absent.

import { DomainNotFoundError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddyBranchId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { CommandOutput } from "@orb/kit/output-compression";
import type { HostCommand, WorkbenchOutputLog, WorkbenchRunResult } from "@orb/workbench";
import { runWorkbench } from "@orb/workbench";
import type { RunBuddyWorkbenchParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import type { BuddySession } from "../contract/workspace.ts";
import { insertBuildLog, selectBuildLog, selectLatestBuildLog } from "../persistence/build-logs.ts";
import { selectAgentGrants } from "../persistence/grants.ts";
import type { WorkspaceOwner } from "../persistence/workspace.ts";
import { selectSession, selectSnapshotFiles, sessionStore } from "../persistence/workspace.ts";
import { readAgentStanding, requireCallerAgent } from "../substrate/agent.ts";
import { createSessionHistory } from "../substrate/history.ts";
import { applyChanges } from "../substrate/workspace.ts";

// The commit message a run's closing snapshot carries until the loop writes its own.
const RUN_COMMIT_MESSAGE = "workbench run";

const buildLogId = typeIdSchema(ID_PREFIX.buddyBuildLog);

function sessionOutputLog(ctx: BuddyContext, owner: WorkspaceOwner, branchId: BuddyBranchId): WorkbenchOutputLog {
  const scope = { ownerUserId: owner.ownerUserId, branchId };
  return {
    previous: (script) => selectLatestBuildLog(ctx.buddyDb, scope, script),
    record: async (script, output): Promise<string> => {
      const id = ctx.idSource.typeId(ID_PREFIX.buddyBuildLog);
      await insertBuildLog(ctx.buddyDb, owner, { id, branchId, command: script, output, at: ctx.now() });
      return id;
    },
    read: async (raw): Promise<CommandOutput | undefined> => {
      const id = buildLogId.safeParse(raw);
      return id.success ? await selectBuildLog(ctx.buddyDb, scope, id.data) : undefined;
    },
  };
}

/** One script on a session the caller already owns: the buddy loop's `bash` tool and the verb below both run here.
 *  `loaded` limits the host commands a small-window run loads. */
export async function runSessionScript(
  ctx: BuddyContext,
  run: WorkspaceOwner & { readonly session: BuddySession },
  script: string,
  loaded?: ReadonlySet<HostCommand>,
): Promise<WorkbenchRunResult> {
  const { ownerUserId, agentUserId, session } = run;
  const seed = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId);
  const history = createSessionHistory(ctx, sessionStore(ctx.buddyDb, { ownerUserId, agentUserId }, session.id), agentUserId, { session, files: seed });
  const result = await runWorkbench({
    principal: agentUserId,
    grants: async (agent, action) => ctx.canAgent(await readAgentStanding(ctx, agent, ownerUserId, selectAgentGrants(ctx.db, agent)), action),
    runGuestScript: (code) => ctx.runScript({ code, owner: agentUserId }),
    git: history.git,
    output: sessionOutputLog(ctx, { ownerUserId, agentUserId }, session.id),
    work: seed,
    mounts: await ctx.readMounts(),
    script,
    ...(loaded === undefined ? {} : { loaded }),
  });
  if (result.kind === "finished") {
    await history.commitIfChanged(applyChanges(seed, result.changes.written, result.changes.removed), RUN_COMMIT_MESSAGE);
  }
  return result;
}

export function createRunWorkbench(ctx: BuddyContext): BuddyService["runWorkbench"] {
  return async ({ principal, sessionId, script }: RunBuddyWorkbenchParams): Promise<WorkbenchRunResult> => {
    const ownerUserId = principal.userId;
    const agentUserId = await requireCallerAgent(ctx, ownerUserId);
    const session = await selectSession(ctx.buddyDb, ownerUserId, sessionId);
    if (session === undefined) {
      throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
    }
    return await runSessionScript(ctx, { ownerUserId, agentUserId, session }, script);
  };
}
