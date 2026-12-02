// verb: runWorkbench — one bash script in the workbench for the caller's buddy, on one of the caller's sessions.
// `/work` is seeded from the session's head snapshot. The script's `git commit` records snapshots on the session's
// branch as it runs, and a finished run whose /work still differs from the head commits once more, so a run ends in
// one snapshot past its last commit at most. A stopped run (deadline, heap, crash) commits nothing at its end, and the host log records its stop code.
// A closing commit past one of `BUDDY_WORKSPACE_CAPS` is refused: the run keeps no change and ends with the host's
// refusal exit, its stderr naming the cap.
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
//
// `run` reaches the plugin domain's dev run for the buddy's user and `logs plugin` that user's own installed plugin's
// log; both draw on the agent principal's share of the Workers, and a slug the user holds no plugin under reads as
// absent like an unknown log id.
//
// A run a step asked for records what ONLY the workbench sees, keyed by that step: its host commands' refusals, the
// plugin guest's refused calls, and the frame its bash child ended on. One fact, one kind, so a read never shows the
// same event twice.

import type { Principal } from "@orb/contracts/identity";
import type { BuddyStepRef } from "@orb/contracts/inference";
import { DomainNotFoundError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddyBranchId, BuddyBuildLogId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { CommandOutput } from "@orb/kit/output-compression";
import type { HostCommand, WorkbenchAnswer, WorkbenchOutputLog, WorkbenchPlugin, WorkbenchRefusal, WorkbenchRunResult } from "@orb/workbench";
import { HOST_REFUSED_EXIT, runWorkbench } from "@orb/workbench";
import { getLog } from "#foundation/observability";
import type { RunBuddyWorkbenchParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import type { BuddyTraceRecordInput } from "../contract/trace.ts";
import type { BuddySession } from "../contract/workspace.ts";
import { insertBuildLog, selectBuildLog, selectLatestBuildLog } from "../persistence/build-logs.ts";
import { selectAgentGrants } from "../persistence/grants.ts";
import type { WorkspaceOwner } from "../persistence/workspace.ts";
import { selectSession, selectSnapshotFiles, sessionStore } from "../persistence/workspace.ts";
import { readAgentStanding, requireCallerAgent } from "../substrate/agent.ts";
import { manifestIdentityOf, zipBundle } from "../substrate/bundle.ts";
import { createSessionHistory } from "../substrate/history.ts";
import { pluginLogLines, trialAnswer } from "../substrate/plugin-run.ts";
import { humanReach } from "../substrate/proposals.ts";
import { applyChanges, workspaceFullRefusal } from "../substrate/workspace.ts";

// The commit message a run's closing snapshot carries until the loop writes its own.
const RUN_COMMIT_MESSAGE = "workbench run";

const buildLogId = typeIdSchema(ID_PREFIX.buddyBuildLog);

function sessionOutputLog(ctx: BuddyContext, owner: WorkspaceOwner, branchId: BuddyBranchId): WorkbenchOutputLog {
  const scope = { ownerUserId: owner.ownerUserId, branchId };
  return {
    previous: (script) => selectLatestBuildLog(ctx.buddyDb, scope, script),
    record: async (script, output): Promise<BuddyBuildLogId> => {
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

// `run` and `logs plugin` reach the plugin host for the buddy's user, on the agent principal's share of the Workers.
function sessionPlugin(ctx: BuddyContext, principal: Principal, agentUserId: UserId): WorkbenchPlugin {
  return {
    trial: async (bundle, call, signal): Promise<WorkbenchAnswer> =>
      trialAnswer(await ctx.trialPlugin({ caller: principal, owner: agentUserId, bundle: zipBundle(bundle), call, signal })),
    log: async (manifest): Promise<readonly string[] | undefined> => {
      const slug = manifestIdentityOf(manifest)?.id;
      const log = slug === undefined ? null : await ctx.readPluginLog(principal, slug);
      return log === null ? undefined : pluginLogLines(log);
    },
  };
}

/** How one script runs: the host commands a small-window run loads, the caller giving up, and — inside a build — the
 *  step whose trace the run's command, refusals, guest and ending belong to. */
interface ScriptOptions {
  readonly loaded?: ReadonlySet<HostCommand> | undefined;
  readonly signal: AbortSignal;
  /** The build step this script is the model's command for. Absent for the `runWorkbench` verb, which no step asked. */
  readonly step?: BuddyStepRef | undefined;
}

type StoppedRun = Extract<WorkbenchRunResult, { readonly kind: "stopped" }>;

// Every stopped run is logged with its code, so the owner can tell a slow script from a hostile one. A crash code
// other than `exited` and `host-fault` is a protocol break only a script that escaped the interpreter makes. A cancel
// is the caller's own, so it logs below the others.
function logStop(ctx: BuddyContext, sessionId: BuddyBranchId, stopped: StoppedRun): void {
  const log = getLog(ctx.logger);
  const fields = { sessionId, limit: stopped.limit, ...(stopped.limit === "crashed" ? { cause: stopped.cause } : {}), detail: stopped.detail };
  if (stopped.limit === "cancelled") {
    log.info(fields, "buddy: a workbench run was cancelled");
  } else {
    log.warn(fields, "buddy: a workbench run stopped");
  }
}

/** One refusal the run reported, as the record its own code says it is: a guest sandbox refusal, or a host command's.
 *  The run's own stop is not here — it is recorded once, from the result it ends in, so a child's ending has one
 *  home. */
function traceRecordOf(step: BuddyStepRef, refusal: WorkbenchRefusal): BuddyTraceRecordInput | undefined {
  if (refusal.code.startsWith("guest:")) {
    return { kind: "guest", step, call: refusal.command ?? "script", code: refusal.code, detail: refusal.detail };
  }
  if (refusal.code.startsWith("stopped:") || refusal.code.startsWith("crashed:")) {
    return undefined;
  }
  return { kind: "refusal", step, code: refusal.code, command: refusal.command, detail: refusal.detail };
}

/** The frame the bash child ended a run on: its own `finished`, or the limit or protocol break that stopped it. */
function childEndingOf(result: WorkbenchRunResult): { readonly frame: string; readonly detail: string | null } {
  return result.kind === "finished"
    ? { frame: "finished", detail: null }
    : { frame: result.limit === "crashed" ? result.cause : result.limit, detail: result.detail };
}

/** One script on a session the caller already owns: the buddy loop's `bash` tool and the verb below both run here. */
export async function runSessionScript(
  ctx: BuddyContext,
  run: WorkspaceOwner & { readonly principal: Principal; readonly session: BuddySession },
  script: string,
  { loaded, signal, step }: ScriptOptions,
): Promise<WorkbenchRunResult> {
  const { ownerUserId, agentUserId, session } = run;
  const seed = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId);
  const history = createSessionHistory(ctx, sessionStore(ctx.buddyDb, { ownerUserId, agentUserId }, session.id), agentUserId, { session, files: seed });
  const result = await runWorkbench({
    principal: agentUserId,
    grants: async (agent, action) => ctx.canAgent(await readAgentStanding(ctx, agent, ownerUserId, selectAgentGrants(ctx.db, agent)), action),
    reach: async () => humanReach(ctx, await ctx.resolvePrincipal(ownerUserId)),
    runGuestScript: (code, cancel) => ctx.runScript({ code, owner: agentUserId, cancel }),
    git: history.git,
    output: sessionOutputLog(ctx, { ownerUserId, agentUserId }, session.id),
    plugin: sessionPlugin(ctx, run.principal, agentUserId),
    // The two faults say different things: a host command that threw was refused to the script and the run went on; a
    // log write that threw costs the log and never the run's work. One callback, two sentences.
    logFault: (error, fault) =>
      getLog(ctx.logger).error(
        { err: error, sessionId: session.id, fault },
        fault === "command"
          ? "buddy: a workbench host command failed; the script saw it refused"
          : "buddy: a workbench host fault was contained; the run kept its work",
      ),
    // Every refusal the host or the plugin guest made lands on the step that asked for the script, under the same ref
    // the step's own record and its wire capture carry; a run no step asked for (the verb below) keeps none.
    ...(step === undefined
      ? {}
      : {
          onRefusal: (refusal: WorkbenchRefusal): void => {
            const record = traceRecordOf(step, refusal);
            if (record !== undefined) {
              ctx.recordTrace(record);
            }
          },
        }),
    signal,
    work: seed,
    mounts: await ctx.readMounts(),
    script,
    ...(loaded === undefined ? {} : { loaded }),
  });
  // One frame per run: the child's own `finished`, or the limit or protocol break that ended it first. The workbench
  // reports a stop through `onRefusal` too, where the classifier drops it, so a run's ending has exactly one record.
  if (step !== undefined) {
    const ending = childEndingOf(result);
    ctx.recordTrace({ kind: "frame", step, frame: ending.frame, detail: ending.detail });
  }
  if (result.kind !== "finished") {
    logStop(ctx, session.id, result);
    return result;
  }
  // One command per script the model ran: its exit code and the log id `logs <id>` reads its full output by. Written on
  // both finished arms, so a run whose closing write a cap refused records the refusal exit it actually ended on. A run
  // whose output log faulted has no id to read it by, and the port already recorded the fault as the step's refusal.
  const finished = (answer: Extract<WorkbenchRunResult, { readonly kind: "finished" }>): typeof answer => {
    if (step !== undefined && answer.logId !== undefined) {
      ctx.recordTrace({ kind: "command", step, exitCode: answer.exitCode, logId: answer.logId });
    }
    return answer;
  };
  try {
    await history.commitIfChanged(applyChanges(seed, result.changes.written, result.changes.removed), { message: RUN_COMMIT_MESSAGE, kind: "run" });
  } catch (error) {
    const refusal = workspaceFullRefusal(error);
    if (refusal === undefined) {
      throw error;
    }
    // Past a workspace cap the run keeps no change and says why, as a run without the write grant does.
    const line = `${refusal}\n`;
    return finished({
      ...result,
      stderr: `${result.stderr}${line}`,
      shown: { ...result.shown, stderr: `${result.shown.stderr}${line}` },
      exitCode: HOST_REFUSED_EXIT,
      changes: { written: new Map(), removed: [] },
    });
  }
  return finished(result);
}

export function createRunWorkbench(ctx: BuddyContext): BuddyService["runWorkbench"] {
  return async ({ principal, sessionId, script }: RunBuddyWorkbenchParams): Promise<WorkbenchRunResult> => {
    const ownerUserId = principal.userId;
    const agentUserId = await requireCallerAgent(ctx, ownerUserId);
    const session = await selectSession(ctx.buddyDb, ownerUserId, sessionId);
    if (session === undefined) {
      throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
    }
    // No procedure reaches this verb: the buddy's loop runs its bash through `runSessionScript` with the build's own
    // signal, and this door is the harness's. It therefore owns its lifetime, which the workbench's deadline ends.
    return await runSessionScript(ctx, { ownerUserId, agentUserId, principal, session }, script, { signal: new AbortController().signal });
  };
}
