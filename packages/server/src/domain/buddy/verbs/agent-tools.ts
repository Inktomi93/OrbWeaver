// verbs: the buddy loop's tools (D363, D366), registered at compose on the tool-use registry's agent partition.
// Each finds its live loop run by the execution's run key; a call with no live run does nothing.
//
// `bash` runs one script in the workbench, and the model reads the workbench's shown copy, never the raw output.
// `write` and `edit` are structured, so the approval diff gets each change as a whole file, and their results reach the
// model uncompressed.
//
// SECURITY: `write` and `edit` ask `canAgent` for `workspace-write` over a standing read at that moment, as the
// workbench's host commands do; every path passes the workbench's one workspace path rule, and the file set the
// commit would leave passes the same count and byte caps a run meets. An `edit` whose old text the model was never
// shown verbatim is refused and answers the file's current text (D366); "shown" is read from the stored session record
// plus this step's calls so far, never from the copy a step sent, so a trimmed result still counts as seen.
//
// SECURITY: `connections` and `draft_connection` are chat-area tools and read no workspace. Each asks `canAgent` for
// `propose` the same way. They reach the connection domain only through its two agent views, which dial nothing,
// resolve no host name and read no credential, and which answer for the human's own Principal, so the buddy sees and
// drafts only what that human's own doors show. No buddy tool can test a connection, list a server's models or see a
// key. A draft names no key: the user applies it from a host card and types any key into the app's own key form.

import type { AgentAction, Principal } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import type { AgentToolExecutionData, ToolHandlerResult } from "@orb/contracts/tool-use";
import type { BuddyBranchId } from "@orb/kit/ids";
import type { HostCommand, WorkbenchCheckRun } from "@orb/workbench";
import { workspaceFilesRefusal, workspacePath } from "@orb/workbench";
import { z } from "zod";
import type { BuddyContext, RegisterAgentTool } from "../contract/service.ts";
import type { BuddySession } from "../contract/workspace.ts";
import { selectAgentGrants } from "../persistence/grants.ts";
import { selectLoopEntries } from "../persistence/loop.ts";
import type { WorkspaceOwner } from "../persistence/workspace.ts";
import { selectSession, selectSnapshotFiles, sessionStore } from "../persistence/workspace.ts";
import { readAgentStanding } from "../substrate/agent.ts";
import { createSessionHistory } from "../substrate/history.ts";
import type { runSessionScript } from "./run-workbench.ts";

/** The session-script runner, injected by the service so this verb never imports another verb. */
type RunScript = typeof runSessionScript;

/** One `send` while it runs: who it acts for, its session, and what this step's calls have shown the model. */
export interface LiveRun {
  readonly principal: Principal;
  readonly owner: WorkspaceOwner;
  readonly sessionId: BuddyBranchId;
  /** The host commands a run loads; `undefined` loads every one. */
  readonly loaded: Set<HostCommand> | undefined;
  /** What this step's earlier calls showed the model, before the step is stored. */
  readonly stepSeen: string[];
  /** The current call's shown text, asked commands and check runs, which the loop stores on the call's record. */
  call: { readonly seen: string[]; readonly asked: HostCommand[]; readonly checks: WorkbenchCheckRun[] };
}

/** The live runs by run key: a session's id, since one loop runs per session at a time. */
export type LiveRuns = Map<string, LiveRun>;

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();

const NO_RUN: ToolHandlerResult = { ok: false, error: "no buddy loop is running for this call" };

const bashArgs = z.strictObject({ script: z.string().min(1).describe("The bash script to run in /work.") });
const writeArgs = z.strictObject({
  path: z.string().describe("The file's path relative to /work, such as src/main.ts."),
  content: z.string().describe("The file's whole new text."),
});
const editArgs = z.strictObject({
  path: z.string().describe("The file's path relative to /work."),
  oldText: z.string().min(1).describe("Text the file holds exactly once, as you saw it verbatim."),
  newText: z.string().describe("The text that replaces it."),
});
const connectionsArgs = z.strictObject({});
const draftConnectionArgs = z.strictObject({
  draft: z
    .string()
    .min(1)
    .describe("The new connection as a JSON object: providerId, baseUrl (null when the provider fixes it), model, and optional label, api and declared."),
});

interface Head {
  readonly live: LiveRun;
  readonly session: BuddySession;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

// The live run and its session's head, read fresh: an earlier write in the same step moved the head.
async function headOf(ctx: BuddyContext, runs: LiveRuns, exec: AgentToolExecutionData): Promise<Head | undefined> {
  const live = runs.get(exec.runKey);
  const session = live === undefined ? undefined : await selectSession(ctx.buddyDb, live.owner.ownerUserId, live.sessionId);
  if (live === undefined || session === undefined) {
    return undefined;
  }
  return { live, session, files: await selectSnapshotFiles(ctx.buddyDb, live.owner.ownerUserId, session.headSnapshotId) };
}

// Why the agent may not take `action` now, from a standing read at this moment, or `undefined` when it may.
async function agentRefusal(ctx: BuddyContext, owner: WorkspaceOwner, action: AgentAction): Promise<string | undefined> {
  const verdict = ctx.canAgent(await readAgentStanding(ctx, owner.agentUserId, owner.ownerUserId, selectAgentGrants(ctx.db, owner.agentUserId)), action);
  return verdict.allowed ? undefined : `refused: ${agentRefusalLabel(verdict.refusal, action)}`;
}

// Commit `files` as the session's next snapshot, or say why not. A change that changes nothing commits nothing.
async function commitFiles(
  ctx: BuddyContext,
  head: Head,
  change: { readonly files: ReadonlyMap<string, Uint8Array>; readonly message: string },
): Promise<string | undefined> {
  const refused = await agentRefusal(ctx, head.live.owner, "workspace-write");
  if (refused !== undefined) {
    return refused;
  }
  const { owner } = head.live;
  const refusal = workspaceFilesRefusal(change.files);
  if (refusal !== undefined) {
    return `the workspace would hold ${refusal}`;
  }
  await createSessionHistory(ctx, sessionStore(ctx.buddyDb, owner, head.session.id), owner.agentUserId, head).commitIfChanged(change.files, change.message);
  return undefined;
}

async function shownCorpus(ctx: BuddyContext, live: LiveRun): Promise<readonly string[]> {
  const entries = await selectLoopEntries(ctx.buddyDb, { ownerUserId: live.owner.ownerUserId, branchId: live.sessionId });
  return [...entries.flatMap((entry) => (entry.kind === "tool" ? entry.seen : [])), ...live.stepSeen, ...live.call.seen];
}

async function runBash(
  ctx: BuddyContext,
  runScript: RunScript,
  head: Head,
  { script, signal }: { readonly script: string; readonly signal: AbortSignal },
): Promise<ToolHandlerResult> {
  const { live } = head;
  const result = await runScript(ctx, { ...live.owner, principal: live.principal, session: head.session }, script, { loaded: live.loaded, signal });
  if (result.kind === "stopped") {
    return { ok: false, error: `the run stopped (${result.limit}): ${result.detail}` };
  }
  live.call.seen.push(result.shown.stdout, result.shown.stderr);
  live.call.asked.push(...result.asked);
  live.call.checks.push(...result.checks);
  for (const command of result.asked) {
    live.loaded?.add(command);
  }
  return { ok: true, value: { exitCode: result.exitCode, stdout: result.shown.stdout, stderr: result.shown.stderr } };
}

async function runWrite(ctx: BuddyContext, head: Head, args: z.infer<typeof writeArgs>): Promise<ToolHandlerResult> {
  const path = workspacePath(args.path);
  if (path === undefined) {
    return { ok: false, error: `write: ${JSON.stringify(args.path)} is not a path inside /work` };
  }
  const refused = await commitFiles(ctx, head, { files: new Map([...head.files, [path, encoder.encode(args.content)]]), message: `write ${path}` });
  if (refused !== undefined) {
    return { ok: false, error: `write: ${refused}` };
  }
  head.live.call.seen.push(args.content);
  return { ok: true, value: { path, characters: args.content.length } };
}

function fileText(bytes: Uint8Array): string | undefined {
  try {
    return decoder.decode(bytes);
  } catch (error) {
    // A fatal decoder throws a TypeError on bytes that are not UTF-8: a binary file, which edit cannot address.
    if (error instanceof TypeError) {
      return undefined;
    }
    throw error;
  }
}

async function runEdit(ctx: BuddyContext, head: Head, args: z.infer<typeof editArgs>): Promise<ToolHandlerResult> {
  const path = workspacePath(args.path);
  const bytes = path === undefined ? undefined : head.files.get(path);
  if (path === undefined || bytes === undefined) {
    return { ok: false, error: `edit: /work holds no file ${JSON.stringify(args.path)}` };
  }
  const current = fileText(bytes);
  if (current === undefined) {
    return { ok: false, error: `edit: ${path} is not UTF-8 text; use write to replace it` };
  }
  const occurrences = current.split(args.oldText).length - 1;
  const seen = (await shownCorpus(ctx, head.live)).some((text) => text.includes(args.oldText));
  if (!seen || occurrences === 0) {
    head.live.call.seen.push(current);
    return { ok: false, error: `edit: the old text is not text you were shown verbatim in ${path}. Its current text:\n${current}` };
  }
  if (occurrences > 1) {
    return { ok: false, error: `edit: the old text occurs ${String(occurrences)} times in ${path}; include more of it so it occurs once` };
  }
  const next = current.replace(args.oldText, () => args.newText);
  const refused = await commitFiles(ctx, head, { files: new Map([...head.files, [path, encoder.encode(next)]]), message: `edit ${path}` });
  if (refused !== undefined) {
    return { ok: false, error: `edit: ${refused}` };
  }
  head.live.call.seen.push(args.newText);
  return { ok: true, value: { path } };
}

async function readCatalog(ctx: BuddyContext, live: LiveRun): Promise<ToolHandlerResult> {
  const refused = await agentRefusal(ctx, live.owner, "propose");
  return refused === undefined ? { ok: true, value: await ctx.readConnectionCatalog(live.principal) } : { ok: false, error: `connections: ${refused}` };
}

// The draft is judged by the op the card's review and the apply both run, so what this answers is what the card shows.
async function checkDraft(ctx: BuddyContext, live: LiveRun, args: z.infer<typeof draftConnectionArgs>): Promise<ToolHandlerResult> {
  const refused = await agentRefusal(ctx, live.owner, "propose");
  if (refused !== undefined) {
    return { ok: false, error: `draft_connection: ${refused}` };
  }
  let draft: unknown;
  try {
    draft = JSON.parse(args.draft);
  } catch {
    return { ok: false, error: "draft_connection: the draft is not JSON" };
  }
  const check = await ctx.checkConnectionDraft(live.principal, draft);
  if (!check.admitted) {
    return { ok: false, error: `draft_connection: the draft is refused: ${check.issues.join("; ")}` };
  }
  return { ok: true, value: { providerLabel: check.providerLabel, endpoint: check.endpoint, keyNeed: check.keyNeed } };
}

export function createRegisterAgentTools(ctx: BuddyContext, runs: LiveRuns, runScript: RunScript): (register: RegisterAgentTool) => void {
  return (register) => {
    register({
      name: "bash",
      source: "agent",
      description:
        "Run a bash script in the session's workspace (/work), with /sdk, /skills and /examples read-only beside it. Returns its exit code and output.",
      argsSchema: bashArgs,
      handler: async ({ script }, exec) => {
        const head = await headOf(ctx, runs, exec);
        return head === undefined ? NO_RUN : await runBash(ctx, runScript, head, { script, signal: exec.signal });
      },
    });
    register({
      name: "write",
      source: "agent",
      description: "Create or replace one file in /work with the whole text given.",
      argsSchema: writeArgs,
      handler: async (args, exec) => {
        const head = await headOf(ctx, runs, exec);
        return head === undefined ? NO_RUN : await runWrite(ctx, head, args);
      },
    });
    register({
      name: "edit",
      source: "agent",
      description: "Replace text in one file in /work. oldText must occur in the file exactly once and must be text you saw verbatim.",
      argsSchema: editArgs,
      handler: async (args, exec) => {
        const head = await headOf(ctx, runs, exec);
        return head === undefined ? NO_RUN : await runEdit(ctx, head, args);
      },
    });
    register({
      name: "connections",
      source: "agent",
      description:
        "List the model providers your user may add a connection on, and the connections they have: provider, model and server. Keys, test results and model lists are never shown.",
      argsSchema: connectionsArgs,
      handler: async (_args, exec) => {
        const live = runs.get(exec.runKey);
        return live === undefined ? NO_RUN : await readCatalog(ctx, live);
      },
    });
    register({
      name: "draft_connection",
      source: "agent",
      description:
        "Check a draft of a new connection for your user. Your user applies it from a card and types any key into the app's own key form; never put a key in a draft.",
      argsSchema: draftConnectionArgs,
      handler: async (args, exec) => {
        const live = runs.get(exec.runKey);
        return live === undefined ? NO_RUN : await checkDraft(ctx, live, args);
      },
    });
  };
}
