// verbs: send, compact, context, setContextSize and transcript — the buddy loop (D366). Orbweaver's own loop over
// `@orb/inference`: each step is one chat turn on the buddy role's connection, which the executor funds as the buddy
// task under background consent, and the tools resolve only through the tool-use registry's agent partition.
//
// One step: compact first when the fill passes the compaction threshold, refuse the step when the copy would still
// start past the context size, send the copy, store the reply, then run its tool calls one at a time. On a wire whose
// backend runs the tool rounds itself (the Agent SDK), the calls arrive through the offer's execute during the turn,
// so trimming and compaction apply between steps only.
//
// NEVER READS MODEL PROSE. The loop acts only on tool calls and the finish of a turn. A compaction's summary is context
// the next steps send; the open state beside it is written from the host's own rows, and nothing reads state back out
// of the summary.
//
// SECURITY: every verb acts for its caller's own buddy (`requireCallerAgent`) on one of the caller's own sessions,
// so another user's session id reads as not found, whatever the caller's role.

import type { Principal } from "@orb/contracts/identity";
import type { BUDDY_TASK } from "@orb/contracts/inference";
import type { CarryReasoning, UserIntent } from "@orb/contracts/preset";
import type { ChatResult, ChatTurnInput, Resolved, ToolCallInput } from "@orb/inference";
import { generationOf, NoConnectionError, resolveCarryReasoning } from "@orb/inference";
import { DomainConflictError, DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddyBranchId } from "@orb/kit/ids";
import { estimateTokens } from "@orb/kit/tokens";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type {
  BuddyContextView,
  BuddyLoopEntry,
  BuddyLoopEntryWrite,
  BuddyLoopSpend,
  BuddySendResult,
  BuddyStepUsage,
  BuddyTranscriptEntry,
} from "../contract/loop.ts";
import { BUDDY_CARRY, BUDDY_TOOL_NAMES, COMPACT_AT_SHARE, LOOP_STEPS_MAX, REPLY_RESERVE_SHARE, SMALL_WINDOW_CORE_COMMANDS } from "../contract/loop.ts";
import type { BuddyContextParams, BuddySendParams, BuddySessionParams, SetBuddyContextSizeParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService, BuddyToolOffer } from "../contract/service.ts";
import type { BuddySession } from "../contract/workspace.ts";
import { selectLatestSessionRun } from "../persistence/build-logs.ts";
import { appendLoopEntries, selectLoopEntries } from "../persistence/loop.ts";
import { selectContextTokens, writeContextTokens } from "../persistence/settings.ts";
import type { WorkspaceOwner } from "../persistence/workspace.ts";
import { selectSession } from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { compactionCopy, contextFill, contextSizeOf, sendCopy, visibleEntries } from "../substrate/context.ts";
import { buddySystemPrompt, COMPACTION_INSTRUCTION } from "../substrate/prompt.ts";
import type { LiveRun, LiveRuns } from "./agent-tools.ts";

type BuddyConnection = Resolved<typeof BUDDY_TASK>;

// The places of a dollar amount the open state prints.
const USD_DIGITS = 4;

interface OwnedSession {
  readonly owner: WorkspaceOwner;
  readonly session: BuddySession;
}

async function callerSession(ctx: BuddyContext, principal: Principal, sessionId: BuddyBranchId): Promise<OwnedSession> {
  const agentUserId = await requireCallerAgent(ctx, principal.userId);
  const session = await selectSession(ctx.buddyDb, principal.userId, sessionId);
  if (session === undefined) {
    throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
  }
  return { owner: { ownerUserId: principal.userId, agentUserId }, session };
}

async function loopConnection(ctx: BuddyContext, principal: Principal, signal: AbortSignal): Promise<BuddyConnection> {
  let resolved: BuddyConnection;
  try {
    resolved = await ctx.resolveBuddyConnection(principal, signal);
  } catch (err) {
    if (err instanceof NoConnectionError) {
      const unset = new DomainOperationError(BUDDY_OP_CODES.modelUnset, "assign a model to your buddy's role first");
      unset.cause = err;
      throw unset;
    }
    throw err;
  }
  if (generationOf(resolved).tools === undefined) {
    throw new DomainOperationError(BUDDY_OP_CODES.modelNoTools, "your buddy's model makes no tool calls; assign a model that does");
  }
  return resolved;
}

async function contextViewOf(
  ctx: BuddyContext,
  agentUserId: OwnedSession["owner"]["agentUserId"],
  resolved: BuddyConnection,
): Promise<Omit<BuddyContextView, "fill">> {
  return contextSizeOf(generationOf(resolved), await selectContextTokens(ctx.db, agentUserId));
}

function usageOf(result: ChatResult): BuddyStepUsage {
  return { tokensIn: result.usage.tokensIn, tokensOut: result.usage.tokensOut, costUsd: result.usage.costUsd };
}

// A local connection has no money check: it still counts tokens, and its spend carries no money.
function spendOf(usages: readonly BuddyStepUsage[], metered: boolean): BuddyLoopSpend {
  return {
    tokens: usages.reduce((sum, usage) => sum + (usage.tokensIn ?? 0) + (usage.tokensOut ?? 0), 0),
    costUsd: metered ? usages.reduce((sum, usage) => sum + (usage.costUsd ?? 0), 0) : null,
  };
}

function recordUsages(entries: readonly BuddyLoopEntry[]): BuddyStepUsage[] {
  return entries.flatMap((entry) => (entry.kind === "assistant" || entry.kind === "compaction" ? [entry.usage] : []));
}

// The open state a compaction records, from the host's own rows: never from the model's summary.
async function openStateOf(ctx: BuddyContext, owned: OwnedSession, entries: readonly BuddyLoopEntry[], metered: boolean): Promise<string> {
  const session = (await selectSession(ctx.buddyDb, owned.owner.ownerUserId, owned.session.id)) ?? owned.session;
  const run = await selectLatestSessionRun(ctx.buddyDb, { ownerUserId: owned.owner.ownerUserId, branchId: session.id });
  const spend = spendOf(recordUsages(entries), metered);
  return [
    `Session: ${session.name} (${session.id})`,
    `Head snapshot: ${session.headSnapshotId}`,
    run === undefined ? "Latest bash run: none yet" : `Latest bash run: exit ${String(run.exitCode)}, full output: logs ${run.id}`,
    "Pending approvals: none",
    `Spent so far: ${String(spend.tokens)} tokens${spend.costUsd === null ? "" : `, $${spend.costUsd.toFixed(USD_DIGITS)}`}`,
  ].join("\n");
}

interface LoopTurn {
  readonly ctx: BuddyContext;
  readonly resolved: BuddyConnection;
  readonly smallWindow: boolean;
  readonly signal: AbortSignal;
}

// A step asks the house carry policy for the tool-chain rung; the wire reads the same intent, so a prefix-bound model
// gets `drop_block` exactly when the copy carries reasoning.
const STEP_INTENT: UserIntent = { carryReasoning: BUDDY_CARRY };
// A compaction turn carries no reasoning and no tool blocks (`compactionCopy`).
const COMPACTION_INTENT: UserIntent = {};

function stepCarry(turn: LoopTurn): CarryReasoning {
  return resolveCarryReasoning(STEP_INTENT, generationOf(turn.resolved), []);
}

function turnInput(turn: LoopTurn, params: UserIntent, history: ChatTurnInput["history"], tools: ChatTurnInput["tools"]): ChatTurnInput {
  return {
    connection: turn.resolved,
    params,
    systemPrompt: { static: buddySystemPrompt(turn.smallWindow), dynamic: "" },
    signal: turn.signal,
    history,
    ...(tools === undefined ? {} : { tools }),
  };
}

async function compactSession(turn: LoopTurn, owned: OwnedSession, size: number, manual: boolean): Promise<BuddyStepUsage | undefined> {
  const { ctx } = turn;
  const entries = await selectLoopEntries(ctx.buddyDb, { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id });
  const last = entries.at(-1);
  if (visibleEntries(entries).rest.length === 0 || last === undefined) {
    if (manual) {
      throw new DomainOperationError(BUDDY_OP_CODES.nothingToCompact, "nothing has happened since the last compaction");
    }
    return undefined;
  }
  const history = compactionCopy(entries, size);
  const result = await ctx.runChatTurn(
    turnInput(turn, COMPACTION_INTENT, [...history, { role: "user", content: [{ type: "text", text: COMPACTION_INSTRUCTION }] }], undefined),
  );
  const usage = usageOf(result);
  const openState = await openStateOf(ctx, owned, entries, turn.resolved.provider.metered);
  await appendLoopEntries(
    ctx.buddyDb,
    { owner: owned.owner, branchId: owned.session.id },
    [{ kind: "compaction", summary: result.reply, openState, throughSeq: last.seq, manual, usage }],
    ctx.now(),
  );
  return usage;
}

async function executeCall(
  offer: BuddyToolOffer,
  live: LiveRun,
  call: Pick<ToolCallInput, "toolCallId" | "name" | "arguments">,
  signal: AbortSignal,
): Promise<Extract<BuddyLoopEntryWrite, { kind: "tool" }>> {
  live.call = { seen: [], asked: [] };
  const record = await offer.execute(call, {
    principal: live.principal,
    chatId: null,
    turnId: null,
    membership: null,
    automationDepth: 0,
    runKey: live.sessionId,
    signal,
  });
  return {
    kind: "tool",
    toolCallId: call.toolCallId,
    name: call.name,
    arguments: call.arguments,
    result: record.result ?? "",
    isError: record.isError,
    seen: live.call.seen,
    asked: live.call.asked,
  };
}

// A call the record shows with no answer: the loop stopped between a step and its calls. The wire needs an answer for
// each call, so the next send records one before it sends anything.
function unansweredCalls(entries: readonly BuddyLoopEntry[]): BuddyLoopEntryWrite[] {
  const lastStep = entries.findLastIndex((entry) => entry.kind === "assistant");
  const step = entries[lastStep];
  if (step?.kind !== "assistant") {
    return [];
  }
  const answered = new Set(entries.slice(lastStep + 1).flatMap((entry) => (entry.kind === "tool" ? [entry.toolCallId] : [])));
  return step.calls
    .filter((call) => !answered.has(call.toolCallId))
    .map((call) => ({
      kind: "tool",
      ...call,
      result: JSON.stringify({ error: "not run: the loop stopped before this call ran" }),
      isError: true,
      seen: [],
      asked: [],
    }));
}

interface StepOutcome {
  readonly usage: BuddyStepUsage;
  readonly reply: string;
  readonly continues: boolean;
}

async function runStep(turn: LoopTurn, owned: OwnedSession, live: LiveRun, offer: BuddyToolOffer): Promise<StepOutcome> {
  const { ctx } = turn;
  const scope = { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id };
  const view = await contextViewOf(ctx, owned.owner.agentUserId, turn.resolved);
  let compactionUsage: BuddyStepUsage | undefined;
  if (contextFill(await selectLoopEntries(ctx.buddyDb, scope)) > view.size * COMPACT_AT_SHARE) {
    compactionUsage = await compactSession(turn, owned, view.size, false);
  }
  const entries = await selectLoopEntries(ctx.buddyDb, scope);
  const copy = sendCopy(entries, view.size, stepCarry(turn));
  const sending = contextFill(entries) + estimateTokens(buddySystemPrompt(turn.smallWindow));
  if (sending > view.size * (1 - REPLY_RESERVE_SHARE)) {
    throw new DomainOperationError(
      BUDDY_OP_CODES.contextOver,
      `the session needs about ${String(sending)} tokens even after compaction, past its ${String(view.size)}-token context size; raise the size or start a new session`,
    );
  }
  const backendCalls: Extract<BuddyLoopEntryWrite, { kind: "tool" }>[] = [];
  const tools: ChatTurnInput["tools"] = copy.restatement
    ? undefined
    : {
        offer: {
          definitions: offer.definitions,
          turnLimit: LOOP_STEPS_MAX,
          execute: async (call) => {
            const entry = await executeCall(offer, live, call, turn.signal);
            backendCalls.push(entry);
            live.stepSeen.push(...entry.seen);
            return { text: entry.result, isError: entry.isError };
          },
        },
      };
  const result = await ctx.runChatTurn(turnInput(turn, STEP_INTENT, copy.history, tools));
  const calls = result.toolCalls ?? [];
  const usage = usageOf(result);
  await appendLoopEntries(
    ctx.buddyDb,
    { owner: owned.owner, branchId: owned.session.id },
    [
      {
        kind: "assistant",
        text: result.reply,
        reasoning: result.reasoningParts ?? [],
        calls: [
          ...backendCalls.map(({ toolCallId, name, arguments: args }) => ({ toolCallId, name, arguments: args })),
          ...calls.map((call) => ({
            toolCallId: call.toolCallId,
            name: call.name,
            arguments: call.arguments,
            ...(call.thoughtSignature === undefined ? {} : { thoughtSignature: call.thoughtSignature }),
            ...(call.openrouter === undefined ? {} : { openrouter: call.openrouter }),
          })),
        ],
        usage,
        restatement: copy.restatement,
      },
      ...backendCalls,
    ],
    ctx.now(),
  );
  live.stepSeen.length = 0;
  for (const call of calls) {
    await appendLoopEntries(ctx.buddyDb, { owner: owned.owner, branchId: owned.session.id }, [await executeCall(offer, live, call, turn.signal)], ctx.now());
  }
  const usages = compactionUsage === undefined ? [usage] : [compactionUsage, usage];
  return { usage: usages.length === 1 ? usage : sumUsage(usages), reply: result.reply, continues: copy.restatement || calls.length > 0 };
}

function sumUsage(usages: readonly BuddyStepUsage[]): BuddyStepUsage {
  const sum = (pick: (usage: BuddyStepUsage) => number | null): number | null =>
    usages.every((usage) => pick(usage) === null) ? null : usages.reduce((total, usage) => total + (pick(usage) ?? 0), 0);
  return { tokensIn: sum((usage) => usage.tokensIn), tokensOut: sum((usage) => usage.tokensOut), costUsd: sum((usage) => usage.costUsd) };
}

export function createLoopVerbs(ctx: BuddyContext, runs: LiveRuns): Pick<BuddyService, "send" | "compact" | "context" | "setContextSize" | "transcript"> {
  return {
    send: async ({ principal, sessionId, text }: BuddySendParams): Promise<BuddySendResult> => {
      const owned = await callerSession(ctx, principal, sessionId);
      if (runs.has(owned.session.id)) {
        throw new DomainConflictError("your buddy is already working in this session");
      }
      const signal = new AbortController().signal;
      const resolved = await loopConnection(ctx, principal, signal);
      const view = await contextViewOf(ctx, owned.owner.agentUserId, resolved);
      const scope = { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id };
      const entries = await selectLoopEntries(ctx.buddyDb, scope);
      const asked = entries.flatMap((entry) => (entry.kind === "tool" ? entry.asked : []));
      const live: LiveRun = {
        principal,
        owner: owned.owner,
        sessionId: owned.session.id,
        loaded: view.smallWindow ? new Set([...SMALL_WINDOW_CORE_COMMANDS, ...asked]) : undefined,
        stepSeen: [],
        call: { seen: [], asked: [] },
      };
      runs.set(owned.session.id, live);
      try {
        await appendLoopEntries(
          ctx.buddyDb,
          { owner: owned.owner, branchId: owned.session.id },
          [...unansweredCalls(entries), { kind: "user", text }],
          ctx.now(),
        );
        const turn: LoopTurn = { ctx, resolved, smallWindow: view.smallWindow, signal };
        const offer = ctx.agentTools(BUDDY_TOOL_NAMES);
        const usages: BuddyStepUsage[] = [];
        for (let steps = 1; steps <= LOOP_STEPS_MAX; steps += 1) {
          const outcome = await runStep(turn, owned, live, offer);
          usages.push(outcome.usage);
          if (!outcome.continues) {
            return { end: "replied", reply: outcome.reply, steps, spend: spendOf(usages, resolved.provider.metered) };
          }
        }
        return { end: "step-limit", reply: "", steps: LOOP_STEPS_MAX, spend: spendOf(usages, resolved.provider.metered) };
      } finally {
        runs.delete(owned.session.id);
      }
    },
    compact: async ({ principal, sessionId }: BuddySessionParams): Promise<void> => {
      const owned = await callerSession(ctx, principal, sessionId);
      if (runs.has(owned.session.id)) {
        throw new DomainConflictError("your buddy is already working in this session");
      }
      const signal = new AbortController().signal;
      const resolved = await loopConnection(ctx, principal, signal);
      const view = await contextViewOf(ctx, owned.owner.agentUserId, resolved);
      await compactSession({ ctx, resolved, smallWindow: view.smallWindow, signal }, owned, view.size, true);
    },
    context: async ({ principal, sessionId }: BuddyContextParams): Promise<BuddyContextView> => {
      const agentUserId = await requireCallerAgent(ctx, principal.userId);
      const owned = sessionId === undefined ? undefined : await callerSession(ctx, principal, sessionId);
      const view = await contextViewOf(ctx, agentUserId, await loopConnection(ctx, principal, new AbortController().signal));
      const fill =
        owned === undefined ? null : contextFill(await selectLoopEntries(ctx.buddyDb, { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id }));
      return { ...view, fill };
    },
    setContextSize: async ({ principal, tokens }: SetBuddyContextSizeParams): Promise<void> => {
      const agentUserId = await requireCallerAgent(ctx, principal.userId);
      await writeContextTokens(ctx.db, agentUserId, tokens, ctx.now());
    },
    transcript: async ({ principal, sessionId }: BuddySessionParams): Promise<readonly BuddyTranscriptEntry[]> => {
      const owned = await callerSession(ctx, principal, sessionId);
      const entries = await selectLoopEntries(ctx.buddyDb, { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id });
      return entries.map((entry) =>
        entry.kind === "assistant"
          ? {
              ...entry,
              reasoning: entry.reasoning.map((part) => part.text).join(""),
              calls: entry.calls.map(({ toolCallId, name, arguments: args }) => ({ toolCallId, name, arguments: args })),
            }
          : entry,
      );
    },
  };
}
