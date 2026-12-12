// verbs: send, compact, context, setContextSize and transcript, and the build run — the buddy loop (D364, D366).
// Orbweaver's own loop over `@orb/inference`: each step is one chat turn on the buddy role's connection, which the
// executor funds as the buddy task under background consent, and the tools resolve only through the tool-use
// registry's agent partition.
//
// `send` starts a build: a `buddy-build` workload, which runs the loop until the buddy replies with no tool call, the
// step limit, its token or money cap, or a run of failed checks. An `ask_user` call holds its turn open until the user's
// answer lands through `send`, which resumes that same build with the answer as the call's result — no second build, no
// queue line. The workloads queue admits one active build per user, and the `agent` lane runs two at once, so one
// owner's build parked on its question never holds up another owner's. A build's
// record and spend are the session's entries after the one it started after, read back before every step, so a rerun
// after a restart continues the build it began and no counter can drift from the record.
//
// One step: compact first when the fill passes the compaction threshold, refuse the step when the copy would still
// start past the context size, send the copy, store the reply, then run its tool calls one at a time. Every send is sized
// on the route the selector sends it on (`sendFitOf`): the tool steps on the route that carries tools, the compaction
// turn and the restatement step, which offer none, on the route that carries a tool-less turn. A report follows
// each store, so the Den's live tail reads every finished call and step as it lands. A report's message names the steps
// LANDED so far — the zero-step opening report says "starting", never a step it has not taken — so every report of one
// step carries the same number and the next step is the one that raises it. The workspace
// limit is weighed before a compaction and before the send: the last reported prompt and reply plus the tool output
// stored since is what the next send costs at the least. On a wire whose
// backend runs the tool rounds itself (the Agent SDK), the calls arrive through the offer's execute during the turn,
// so trimming and compaction apply between steps only. The stops that end a build between steps (a run of
// failed checks, the caller's standing, the workspace limit) are asked again before every call on both wires, and after
// each such round through the offer's `afterRound` as the backstop; with no per-round usage on that wire, the limit
// gate inside a step is the step's estimated sends, and the turn's reported usage is still what the ledger charges.
// An ask is no stop: its call waits inside the step on the build's own signal, and the answer that resumes it is the
// call's result. The runtime shows a stop's reason to no output, so the build's result keeps the limit stop's estimate
// itself. Each priced step and compaction charges the spend ledger after its entry is stored.
//
// A tool result is stored clipped to `TOOL_RESULT_CHARS_MAX`, except a run that read a /work file or ran `logs`: that
// copy is what the model may `edit` against, so the record keeps it whole, and a read past the step's prompt room is
// refused with a range read rather than cut to a head. Chat's tools keep the clip: their area cannot read /work.
//
// NEVER READS MODEL PROSE. The loop acts only on tool calls, the finish of a turn and the workbench's structured check
// runs. A compaction's summary is a schema-checked object the host renders once into the row the next steps send; the
// open state beside it is written from the host's own rows, and nothing reads state back out of the summary.
//
// SECURITY: every verb acts for its caller's own buddy (`requireCallerAgent`) on one of the caller's own sessions,
// so another user's session id reads as not found, whatever the caller's role. A build re-reads the caller's buddy
// before every step and before every call, so the instance switch or a deleted buddy refuses the next call, even one
// later in the same batch.

import type { BuddyBuildOutcome, BuddyCompactionTrigger, BuddyEvent, BuddyLimitStop, BuddyStepRecord } from "@orb/contracts/buddy";
import { BUDDY_ASK_TOOL, BUDDY_TOOL_NAMES } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import type { BUDDY_TASK, BuddyStepRef, GenerationCapability, ModelDeltaSink } from "@orb/contracts/inference";
import { contextLimitSource, reasoningReplayOf } from "@orb/contracts/inference";
import type { NotificationType } from "@orb/contracts/notifications";
import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import type { BuddyBuildResult, BuddyFailedCheck, ReportProgress, WorkloadRef } from "@orb/contracts/workloads";
import { BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import type { ChatResult, ChatTurnInput, ProviderErrorKind, Resolved, ResolvedReasoning, SentIntent, ToolCallInput, WordedIntent } from "@orb/inference";
import {
  buddyItemAsk,
  effectiveKnobReadings,
  generationOf,
  generationReadOf,
  ProviderError,
  replayableReasoningParts,
  resolveCarryReasoning,
  resolveChat,
  runStructuredTurn,
  StructuredOutputError,
  toChatRequest,
  wireToolsOf,
} from "@orb/inference";
import { DomainConflictError, DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddyBranchId, UserId } from "@orb/kit/ids";
import { estimateTokens } from "@orb/kit/tokens";
import type { WorkbenchCheckRun } from "@orb/workbench";
import { getLog, traceStructuredRetry } from "#foundation/observability";
import { BUDDY_MESSAGES, BUDDY_OP_CODES, BUDDY_UNAVAILABLE_CODES } from "../contract/errors.ts";
import type { BuddyContextView, BuddyLoopEntry, BuddyLoopEntryWrite, BuddySendFit, BuddyStepUsage, BuddyTranscriptEntry } from "../contract/loop.ts";
import {
  BUDDY_FAILED_CHECKS_MAX,
  BUDDY_ROUNDS_MAX,
  COMPACT_AT_SHARE,
  failedChecksReason,
  LOOP_STEPS_MAX,
  reportedTokens,
  roundCeilingReason,
  SMALL_WINDOW_CORE_COMMANDS,
  storedToolResult,
  unrunRefusal,
} from "../contract/loop.ts";
import type {
  BuddyBuildRunParams,
  BuddyContextParams,
  BuddySendParams,
  BuddySessionParams,
  SetBuddyContextSizeParams,
  SetBuddyLimitParams,
} from "../contract/params.ts";
import type { BuddyBuildMemory, BuddyContext, BuddyService, BuddyToolOffer, ReactionModel, RecordHostEvent } from "../contract/service.ts";
import type { BuddySession } from "../contract/workspace.ts";
import { selectLatestSessionRun } from "../persistence/build-logs.ts";
import type { BuddyBuild } from "../persistence/builds.ts";
import { beginBuild, endBuild, reopenBuild, selectBuild, selectLatestSessionBuild } from "../persistence/builds.ts";
import { selectCompanion, stampSeen } from "../persistence/companion.ts";
import { stoppedBuildOf, workspaceBudget, workspaceLimitReached, writeLimit } from "../persistence/limits.ts";
import { appendLoopEntries, selectLoopEntries, sessionAsks } from "../persistence/loop.ts";
import { holdsProposal, pendingApprovals } from "../persistence/proposal.ts";
import { contextTokensOf, contextViewOf, sendFitOf, writeContextTokens } from "../persistence/settings.ts";
import { chargeSpend } from "../persistence/spend.ts";
import type { WorkspaceOwner } from "../persistence/workspace.ts";
import { selectProposalAnswers, selectSession } from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { ceilingDueIn, companionVoice, preambleText } from "../substrate/companion.ts";
import type { BuddyConnection } from "../substrate/connection.ts";
import { addUsage, loopConnection, loopTurnRoute, NO_USAGE, usageOf } from "../substrate/connection.ts";
import {
  compactionCopy,
  promptRoomOf,
  recordTokensOf,
  recordUsages,
  restates,
  sendCopy,
  sendingTokens,
  smallestSessionOf,
  spendOf,
  transcriptOf,
  visibleEntries,
} from "../substrate/context.ts";
import { limitStopOf } from "../substrate/limits.ts";
import { familiarTurnAsk, postureIntent } from "../substrate/preset-intent.ts";
import { buddySystemPrompt, COMPACTION_FORMAT, COMPACTION_INSTRUCTION, compactionSummarySchema, compactionSummaryText } from "../substrate/prompt.ts";
import { holdsInstallOf } from "../substrate/proposals.ts";
import { serialCalls } from "../substrate/serial-calls.ts";
import type { LiveRun, LiveRuns } from "./agent-tools.ts";

// The places of a dollar amount the open state prints.
const USD_DIGITS = 4;

const BUSY_SESSION = "your familiar is already working in this session";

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

// The lines of a failing check's output the open state carries; `logs` shows the rest.
const OPEN_STATE_CHECK_LINES = 8;

const usdText = (usd: number | null): string => (usd === null ? "" : `, $${usd.toFixed(USD_DIGITS)}`);

function approvalsLine(pending: { readonly files: readonly string[]; readonly plugin: string | null }): string {
  const waiting = [...pending.files, ...(pending.plugin === null ? [] : [`the change to plugin ${pending.plugin}`])];
  return waiting.length === 0 ? "Pending approvals: none" : `Pending approvals, waiting for the user: ${waiting.join(", ")}`;
}

function checksLine(entries: readonly BuddyLoopEntry[]): string {
  const checks = entries.flatMap((entry) => (entry.kind === "tool" ? entry.checks : []));
  const failing = failingChecks(checks);
  const last = failing.at(-1);
  if (last === undefined) {
    return checks.length === 0 ? "Checks: none run yet" : "Latest check: passed";
  }
  const output = last.output.split("\n").slice(0, OPEN_STATE_CHECK_LINES).join("\n");
  return `Failing checks: ${String(failing.length)} in a row; the latest, exit ${String(last.exitCode)}:\n${output}`;
}

// The open state a compaction records, from the host's own rows: never from the model's summary. The spend is the
// workspace budget's, so it is the same count the limit stops on.
async function openStateOf(ctx: BuddyContext, turn: CompactTurn, owned: OwnedSession, entries: readonly BuddyLoopEntry[]): Promise<string> {
  const { ownerUserId } = owned.owner;
  const session = (await selectSession(ctx.buddyDb, ownerUserId, owned.session.id)) ?? owned.session;
  const run = await selectLatestSessionRun(ctx.buddyDb, { ownerUserId, branchId: session.id });
  const pending = await pendingApprovals(ctx.buddyDb, ownerUserId, session, holdsInstallOf(ctx, turn.principal));
  const { limit, spent } = await workspaceBudget(ctx.buddyDb, ownerUserId, session.id, turn.resolved.provider.metered);
  return [
    `Session: ${session.name} (${session.id})`,
    `Head snapshot: ${session.headSnapshotId}`,
    run === undefined ? "Latest bash run: none yet" : `Latest bash run: exit ${String(run.exitCode)}, full output: logs ${run.id}`,
    checksLine(entries),
    approvalsLine(pending),
    `Spent so far: ${String(spent.tokens)} tokens${usdText(spent.usd)}`,
    limit === null
      ? "Workspace limit: none set"
      : `Workspace limit: ${limit.tokens === null ? "no token limit" : `${String(limit.tokens)} tokens`}${usdText(limit.usd)}`,
  ].join("\n");
}

interface LoopTurn {
  readonly ctx: BuddyContext;
  /** The buddy's human, whose installs say whether a plugin change still waits. */
  readonly principal: Principal;
  /** The connection addressed by the route a tool turn is sent on. A send that offers no tools is sized on the route
   *  the selector sends it on instead (`sendFitOf`). */
  readonly resolved: BuddyConnection;
  /** The build's generation intent, folded from the familiar's preset once per build. Each step sizes its own reply cap
   *  from it on the route that step is sent on. A compaction reads its own posture instead. */
  readonly intent: WordedIntent;
  readonly smallWindow: boolean;
  readonly signal: AbortSignal;
  /** The build's companion block, or empty outside a build. */
  readonly preamble: string;
  /** The build's live arm: each step's text and reasoning as the model generates it, never from a compaction turn. A
   *  turn outside a build (the manual compact) has none. */
  readonly emitStream?: ModelDeltaSink | undefined;
}

/** A turn that reads no preset: a compaction runs its own posture (`COMPACTION_PARAMS`), so the field is absent rather
 *  than a value no code reads. The manual compact builds this shape; an automatic one passes a step turn through. */
type CompactTurn = Omit<LoopTurn, "intent">;

/** Why a compaction ran, and the step it ran for. A manual compaction belongs to no build and has no step ref, so its
 *  loop entry (which the session pane reads) is its only record; the two automatic triggers name the step whose send
 *  the cut made room for. */
type CompactionCause = { readonly trigger: BuddyCompactionTrigger; readonly step: BuddyStepRef } | { readonly trigger: "manual" };

// A step's generation intent comes from the familiar's preset through the one fold a chat turn uses
// (`substrate/preset-intent.ts`); the wire reads the same intent, so a prefix-bound model gets `drop_block` exactly when
// the copy carries reasoning.
// A compaction turn carries no reasoning and no tool blocks (`compactionCopy`), at the familiar's structured-read posture.
const COMPACTION_PARAMS = postureIntent(SIDE_GEN_POSTURES.buddy_compaction);

// What a turn sends beside the connection and preamble its own turn owns: the sampling intent, the copy, the tools, and
// the live arm only a STEP passes — a compaction's summary is model text with no stored entry for it to become, so
// streaming it would flash words on the Den that then vanish.
interface TurnContent {
  readonly params: SentIntent;
  readonly history: ChatTurnInput["history"];
  readonly tools: ChatTurnInput["tools"];
  /** The depth this copy's history pins its prompt-cache breakpoint at; absent on a compaction turn, whose copy
   *  is rewritten (`compactionCopy`) and owns no stable prefix. */
  readonly cacheBreakpointDepth?: number | undefined;
  readonly onDelta?: ModelDeltaSink | undefined;
  /** The build step this turn runs for; absent on a compaction turn, which belongs to no step. */
  readonly buddyStep?: BuddyStepRef | undefined;
}

function turnInput(turn: CompactTurn, content: TurnContent): ChatTurnInput {
  return {
    connection: turn.resolved,
    params: content.params,
    systemPrompt: { static: buddySystemPrompt(turn.smallWindow), dynamic: turn.preamble },
    signal: turn.signal,
    history: content.history,
    ...(content.cacheBreakpointDepth === undefined ? {} : { cacheBreakpointDepth: content.cacheBreakpointDepth }),
    ...(content.tools === undefined ? {} : { tools: content.tools }),
    ...(content.onDelta === undefined ? {} : { onDelta: content.onDelta }),
    ...(content.buddyStep === undefined ? {} : { buddyStep: content.buddyStep }),
  };
}

async function compactSession(turn: CompactTurn, owned: OwnedSession, cause: CompactionCause): Promise<void> {
  const { ctx } = turn;
  const entries = await selectLoopEntries(ctx.buddyDb, { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id });
  const last = entries.at(-1);
  if (visibleEntries(entries).rest.length === 0 || last === undefined) {
    if (cause.trigger === "manual") {
      throw new DomainOperationError(BUDDY_OP_CODES.nothingToCompact, "nothing has happened since the last compaction");
    }
    return;
  }
  // The turn offers no tools and asks for a structured summary, so it is cut for the route that request goes out on.
  const ask = buddyItemAsk(turn.resolved, { params: COMPACTION_PARAMS, format: COMPACTION_FORMAT });
  const { view } = await sendFitOf(ctx.db, owned.owner.agentUserId, ask);
  const history = compactionCopy(entries, view.size);
  let usage = NO_USAGE;
  try {
    const summary = await runStructuredTurn({
      payloadSchema: compactionSummarySchema,
      onRetry: traceStructuredRetry("buddy-compaction"),
      run: async (correction) => {
        const instruction = correction === undefined ? COMPACTION_INSTRUCTION : `${COMPACTION_INSTRUCTION}\n\n${correction}`;
        const result = await ctx.runChatTurn({
          ...turnInput(turn, {
            params: ask.params,
            history: [...history, { role: "user", content: [{ type: "text", text: instruction }] }],
            tools: undefined,
          }),
          responseFormat: COMPACTION_FORMAT,
        });
        usage = addUsage(usage, usageOf(result));
        return result.reply;
      },
    });
    const openState = await openStateOf(ctx, turn, owned, entries);
    const written = await appendLoopEntries(
      ctx.buddyDb,
      { owner: owned.owner, branchId: owned.session.id },
      [{ kind: "compaction", summary: compactionSummaryText(summary), openState, throughSeq: last.seq, manual: cause.trigger === "manual", usage }],
      ctx.now(),
    );
    // The cut is a trace event like any other: a step's `tokensIn` may fall below the one before it only here, so the
    // row names the trigger, the range the summary covers and the record's estimate on each side of the cut.
    if (cause.trigger !== "manual") {
      turn.ctx.recordTrace({
        kind: "compaction",
        step: cause.step,
        trigger: cause.trigger,
        throughSeq: last.seq,
        foldedTokens: recordTokensOf(entries),
        keptTokens: recordTokensOf(written),
        tokensIn: usage.tokensIn,
        tokensOut: usage.tokensOut,
      });
    }
  } catch (err) {
    if (err instanceof StructuredOutputError) {
      await appendLoopEntries(
        ctx.buddyDb,
        { owner: owned.owner, branchId: owned.session.id },
        [{ kind: "compaction-refused", manual: cause.trigger === "manual", usage }],
        ctx.now(),
      );
      const refused = new DomainOperationError(
        BUDDY_OP_CODES.compactionRefused,
        "the familiar's compaction summary was incomplete twice, so the session was left uncompacted",
      );
      refused.cause = err;
      throw refused;
    }
    throw err;
  } finally {
    // Every attempt the provider answered is spent, whether or not its summary validated.
    await chargeSpend(ctx, owned.owner.ownerUserId, usage, turn.resolved.provider.metered);
  }
}

async function executeCall(
  offer: BuddyToolOffer,
  live: LiveRun,
  call: Pick<ToolCallInput, "toolCallId" | "name" | "arguments">,
  { signal, room }: { readonly signal: AbortSignal; readonly room: number },
): Promise<ToolEntryWrite> {
  live.call = { seen: [], asked: [], ran: [], checks: [], verbatim: false };
  const record = await offer.execute(call, {
    area: "workspace",
    principal: live.principal,
    chatId: null,
    turnId: null,
    membership: null,
    automationDepth: 0,
    runKey: live.sessionId,
    signal,
  });
  const stored = storedToolResult(record.result, { verbatim: live.call.verbatim, room });
  // A refused verbatim read showed the model none of the file, so the call's text is not part of what it saw: an `edit`
  // naming a line past that point must be refused, not accepted from the record.
  if (!stored.shown) {
    live.call.seen.length = 0;
  }
  return {
    kind: "tool",
    toolCallId: call.toolCallId,
    name: call.name,
    arguments: call.arguments,
    result: stored.text,
    isError: record.isError || !stored.shown,
    ...(stored.clipped === undefined ? {} : { clipped: stored.clipped }),
    seen: live.call.seen,
    asked: live.call.asked,
    ran: live.call.ran,
    checks: live.call.checks,
  };
}

// A call the loop answers without running it, in the tool registry's error shape, so the model reads why.
function unrunCall(call: Pick<ToolCallInput, "toolCallId" | "name" | "arguments">, why: string): ToolEntryWrite {
  return {
    kind: "tool",
    toolCallId: call.toolCallId,
    name: call.name,
    arguments: call.arguments,
    result: JSON.stringify({ error: why }),
    isError: true,
    seen: [],
    asked: [],
    ran: [],
    checks: [],
  };
}

// A call the record shows with no answer: the loop stopped between a step and its calls, so nothing recorded whether a
// call ran. "unknown" is the honest word, ahead of its own answer: the command may have done its work before the loop
// died, and a resume must not tell the model it never did. The wire needs an answer for each call, so the next run
// records this one before it sends anything.
function unansweredCalls(entries: readonly BuddyLoopEntry[]): BuddyLoopEntryWrite[] {
  const lastStep = entries.findLastIndex((entry) => entry.kind === "assistant");
  const step = entries[lastStep];
  if (step?.kind !== "assistant") {
    return [];
  }
  const answered = new Set(entries.slice(lastStep + 1).flatMap((entry) => (entry.kind === "tool" ? [entry.toolCallId] : [])));
  return step.calls
    .filter((call) => !answered.has(call.toolCallId))
    .map((call) => unrunCall(call, "unknown: the loop stopped before this call's result was recorded; it may have run"));
}

interface StepOutcome {
  readonly continues: boolean;
  /** The stop a round gate ended the step on, when it ends the build rather than only the step. */
  readonly stop?: BuildStop | undefined;
}

/** Why the step gate ends a step: the reason the model and the runtime are told, and the build's end when the build
 *  ends with it. */
interface RoundStop {
  readonly reason: string;
  readonly stop?: BuildStop | undefined;
}

/** What a step's gate weighs before each call runs and after each round a backend runs: the step's calls so far, and
 *  the estimated tokens the step has sent and not yet been charged for, and would send next. */
type RoundGate = (calls: readonly ToolEntryWrite[], estimate: { readonly sent: number; readonly next: number }) => Promise<RoundStop | null>;

/** The tools a step offers, the gate asked before each of their calls and between the rounds a backend runs, and the
 *  progress report a caller-owned call makes once its entry is stored, so the Den reads the step as it grows. */
interface StepTools {
  /** The build step these tools run for: the ref the step's trace record, its commands, its refusals and its wire
   *  capture all carry, so one step's rows join by one value. */
  readonly step: BuddyStepRef;
  readonly offer: BuddyToolOffer;
  readonly gate: RoundGate;
  readonly report: () => Promise<void>;
}

type ToolEntryWrite = Extract<BuddyLoopEntryWrite, { kind: "tool" }>;

// The familiar's tools, each asking for strict input. The connection's `strictJson` decides whether the ask rides
// (`structured/plan.ts`): a row with no strict mode drops it, so that request goes out as before, and a call's null
// at an optional the strict grammar made required arrives absent.
function strictTools(ctx: BuddyContext): BuddyToolOffer {
  const offer = ctx.agentTools(BUDDY_TOOL_NAMES);
  return { ...offer, definitions: offer.definitions.map((definition) => ({ ...definition, strict: true })) };
}

/** The estimated fixed part of every step's request: the system prompt, the build's preamble and the tool
 *  definitions as the wire sends them, when the step offers them. */
function stepPrefix(smallWindow: boolean, preamble: string, definitions: BuddyToolOffer["definitions"] | undefined): number {
  return (
    estimateTokens(buddySystemPrompt(smallWindow)) +
    estimateTokens(preamble) +
    (definitions === undefined ? 0 : estimateTokens(JSON.stringify(wireToolsOf(definitions))))
  );
}

// Only a step the model took is worth a summary: a record past the last compaction that holds nothing but the user's
// message would compact into a restatement of it, and the step after would send as much again.
const compactable = (entries: readonly BuddyLoopEntry[]): boolean => visibleEntries(entries).rest.some((entry) => entry.kind === "assistant");

// The stop the workspace limit ends the build on before a send of `sending` estimated tokens, or `undefined` to send
// it. The estimate is the last reported prompt and reply plus the output stored since; until some call has reported
// usage the spend is unknown too, so only the limit itself can stop the send.
async function limitStop(turn: LoopTurn, owned: OwnedSession, record: readonly BuddyLoopEntry[], sending: number): Promise<StepOutcome | undefined> {
  const budget = await workspaceBudget(turn.ctx.buddyDb, owned.owner.ownerUserId, owned.session.id, turn.resolved.provider.metered);
  const reported = recordUsages(record).some((usage) => usage.tokensIn !== null);
  const limit = limitStopOf(budget, reported ? sending : 0);
  return limit === null ? undefined : { continues: false, stop: { end: "capped", limit } };
}

/** A step's send, sized on the route it goes out on: the route and the session's context there, the generation intent
 *  with its reply cap sized for that context, and the prompt room the request may hold beside that cap. */
interface StepSend extends BuddySendFit {
  readonly params: SentIntent;
  readonly room: number;
}

// The step's send when it offers tools or not. Both facts decide the route, so a tool-less step is sized on the route
// the selector sends a tool-less turn on, never on the tool route's window.
async function stepFitOf(turn: LoopTurn, owned: OwnedSession, tools: boolean): Promise<StepSend> {
  const { agentUserId } = owned.owner;
  const ask = familiarTurnAsk(turn.resolved, turn.intent, smallestSessionOf(turn.resolved, await contextTokensOf(turn.ctx.db, agentUserId)), tools);
  const { route, view } = await sendFitOf(turn.ctx.db, agentUserId, ask);
  const { params } = ask;
  return { route, view, params, room: promptRoomOf(view.size, generationReadOf(route), params.maxOutputTokens) };
}

// The step the record is about to send: the restatement after a compaction offers no tools, so it is sized on the route
// a tool-less turn goes out on, and every other step keeps the tool route's fit.
async function sentFitOf(turn: LoopTurn, owned: OwnedSession, entries: readonly BuddyLoopEntry[], toolFit: StepSend): Promise<StepSend> {
  return restates(entries) ? await stepFitOf(turn, owned, false) : toolFit;
}

/** The next send the compaction point weighs: the size the loop runs in, the room a send is refused past, and the step
 *  whose prompt they bound. */
interface StepFit {
  readonly size: number;
  readonly room: number;
  readonly step: BuddyStepRef;
}

// Compacts the session when its fill passes the compaction point, unless the limit has no room for that send: a
// compaction sends the whole stored record, tool output included, and is spend like any step. The point never sits
// above the prompt room a send is refused past — a fill between the two could otherwise neither send nor compact.
async function compactFirst(turn: LoopTurn, owned: OwnedSession, offer: BuddyToolOffer, fit: StepFit): Promise<StepOutcome | undefined> {
  const before = await selectLoopEntries(turn.ctx.buddyDb, { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id });
  const filling = sendingTokens(before, stepPrefix(turn.smallWindow, turn.preamble, offer.definitions));
  if (!compactable(before) || filling <= Math.min(fit.size * COMPACT_AT_SHARE, fit.room)) {
    return undefined;
  }
  const refused = await limitStop(turn, owned, before, filling);
  if (refused === undefined) {
    await compactSession(turn, owned, { trigger: "pre-turn", step: fit.step });
  }
  return refused;
}

// The one provider refusal the record can answer: the prompt went past the model's window, and a compaction sends less
// of it. A record with no step past its last compaction cannot shrink, so that overflow ends the build as
// `provider-failed` (`providerFailed`), never as a compaction every later step would repeat.
async function recoverOverflow(
  turn: LoopTurn,
  owned: OwnedSession,
  refused: { readonly entries: readonly BuddyLoopEntry[]; readonly err: unknown },
  step: BuddyStepRef,
): Promise<StepOutcome | undefined> {
  if (!(refused.err instanceof ProviderError) || refused.err.kind !== "context_overflow" || !compactable(refused.entries)) {
    return undefined;
  }
  await compactSession(turn, owned, { trigger: "overflow-recovery", step });
  return { continues: true };
}

// One step's record, written before its spend and reported after both: the trace row that names what it offered and
// what the run answered with, and the assistant entry with every call plus a tool entry per call. The trace is metadata
// only — the reply's text is the session record's, and its literal bytes ride a reply-tapped capture — and it is written
// before the store so a step whose write fails is still the one row that explains it.

// The funnel's own ask, read off its resolved arm rather than re-derived: an `enabled` reasoning resolved a level or
// budget for the wire, `offChosen` marks a preset's stated off, and an unstated effort leaves the model's own default
// standing. A zero `reasoningChars` means different things under each.
function reasoningAskOf(reasoning: ResolvedReasoning): BuddyStepRecord["reasoning"] {
  if (reasoning.enabled) {
    return "on";
  }
  return reasoning.offChosen === true ? "off" : "unset";
}

async function storeStep(
  turn: LoopTurn,
  owned: OwnedSession,
  written: {
    readonly step: BuddyStepRef;
    /** The route the step was sent on, and the context and intent it was sized with there. */
    readonly route: BuddyConnection;
    readonly view: Omit<BuddyContextView, "fill">;
    readonly params: SentIntent;
    readonly generation: GenerationCapability;
    readonly definitions: BuddyToolOffer["definitions"] | undefined;
    readonly copy: ReturnType<typeof sendCopy>;
    readonly result: ChatResult;
    readonly usage: BuddyStepUsage;
    readonly backendCalls: readonly ToolEntryWrite[];
    /** The exact neutral turn the runner was handed, so the record's readout is resolved from the same projection the
     *  backend receives instead of from a second argument set. */
    readonly request: ChatTurnInput;
  },
): Promise<void> {
  const { step, route, view, params, generation, definitions, copy, result, usage, backendCalls, request: input } = written;
  const calls = result.toolCalls ?? [];
  // The turn the runner sends, resolved through the ONE projection in front of every backend: `toChatRequest` is what
  // `runChatTurn` applies, so the record reads the same `params`, `posture` and route the backend does. A field that
  // projection starts carrying reaches both sides or neither; it cannot leave the record behind.
  const request = toChatRequest(input);
  const read = generationReadOf(route);
  const resolved = resolveChat(request.params, read, { posture: request.posture, route });
  turn.ctx.recordTrace({
    kind: "step",
    step,
    tools: definitions?.map((definition) => definition.name) ?? [],
    calls: [...backendCalls.map((entry) => entry.name), ...calls.map((call) => call.name)],
    replyChars: result.reply.length,
    reasoningChars: result.reasoning.length,
    reasoning: reasoningAskOf(resolved.reasoning),
    finishReason: result.finishReason,
    tokensIn: usage.tokensIn,
    tokensOut: usage.tokensOut,
    // What this step was told it had, and who said so: the loop's own view, and the window's source read off
    // the facts BEFORE `windowForPreset` — a guessed route folds its window down to the user's number as a stated
    // `preset-window` attempt, so the windowed copy would report a guess as stated.
    context: {
      window: view.window,
      windowSource: contextLimitSource(read),
      size: view.size,
      requested: view.requested,
      clampReason: view.clampReason,
      smallWindow: view.smallWindow,
    },
    // The pin the copy computed, spelled even when it is 0: a record that ends on a stored tool row pins
    // depth 0, and the record must name the depth the wire is asked to place rather than leave it to be read as none.
    ...(copy.cacheBreakpointDepth === undefined ? {} : { cacheBreakpointDepth: copy.cacheBreakpointDepth }),
    // The samplers and effort the turn sends, labelled beside the funnel, with the rung that produced each value.
    knobs: effectiveKnobReadings(params, generation, resolved),
  });
  await appendLoopEntries(
    turn.ctx.buddyDb,
    { owner: owned.owner, branchId: owned.session.id },
    [
      {
        kind: "assistant",
        text: result.reply,
        reasoning: replayableReasoningParts(result.reasoningParts ?? [], result.reasoning, reasoningReplayOf(generation)),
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
      // The round's calls land in the order the backend ran them: a call after an ask is the model saying it wants the
      // answer before that call runs, so the record keeps the batch's own order (D370).
      ...backendCalls,
    ],
    turn.ctx.now(),
  );
}

async function runStep(turn: LoopTurn, owned: OwnedSession, live: LiveRun, { step, offer, gate, report }: StepTools): Promise<StepOutcome> {
  const { ctx } = turn;
  // Every host command this step runs carries the same ref the step's own record and its wire capture carry, so a
  // command's trace row and the request that asked for it are one step's.
  live.stepTrace = step;
  const scope = { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id };
  // A step is sized on the route it is sent on. A tool step goes where `turn.resolved` is addressed (`loopConnection`);
  // the restatement after a compaction offers no tools and goes where the selector sends a tool-less turn, which can be
  // a route with a smaller window. The compaction point is weighed for the tool step the record is about to send, and
  // the send is sized once the record is read, since a compaction just made is what makes the step a restatement.
  const toolFit = await stepFitOf(turn, owned, true);
  const refusedCompaction = await compactFirst(turn, owned, offer, { size: toolFit.view.size, room: toolFit.room, step });
  if (refusedCompaction !== undefined) {
    return refusedCompaction;
  }
  const entries = await selectLoopEntries(ctx.buddyDb, scope);
  const { route, view, params, room } = await sentFitOf(turn, owned, entries, toolFit);
  const generation = generationOf(route);
  const copy = sendCopy(entries, view.size, resolveCarryReasoning(params, generation, []), reasoningReplayOf(generation));
  // A restatement step offers no tools; every other step sends their definitions beside the prompt.
  const definitions = copy.restatement ? undefined : offer.definitions;
  // The step's fixed part: the system prompt, the build's preamble and the tool definitions. Trimming can drop older
  // entries but never any of this, so a tool result is admitted against the room LEFT after it.
  const prefix = stepPrefix(turn.smallWindow, turn.preamble, definitions);
  const sending = sendingTokens(entries, prefix);
  // The send is the last report plus the output stored since, so it also covers the step after a compaction, whose
  // own spend is charged by now.
  const refused = await limitStop(turn, owned, entries, sending);
  if (refused !== undefined) {
    return refused;
  }
  if (sending > room) {
    throw new DomainOperationError(
      BUDDY_OP_CODES.contextOver,
      `the session needs about ${String(sending)} tokens even after compaction, past its ${String(view.size)}-token context size; raise the size or start a new session`,
    );
  }
  const backendCalls: ToolEntryWrite[] = [];
  // Each round a backend runs resends the step's copy with every call and result so far, so the next send is the
  // copy plus those. Until the step's usage is charged, the step has spent every send before it.
  const estimate = { sent: sending, copy: sending };
  const nextSend = (prior: readonly ToolEntryWrite[]): number =>
    estimate.copy + prior.reduce((sum, entry) => sum + estimateTokens(entry.arguments) + estimateTokens(entry.result), 0);
  const gated: { last: RoundStop | null } = { last: null };
  // SECURITY: the gate is asked before every call, on both wires, over the step's calls that ran before it. A model
  // batches several calls into one round, so a stop that trips partway through a batch (a switch-off, the limit, the
  // failed-check run, an ask) refuses the calls after it instead of waiting for the round to end; the refused call
  // does not run and its answer names the stop.
  const gatedCall = async (call: Pick<ToolCallInput, "toolCallId" | "name" | "arguments">, prior: readonly ToolEntryWrite[]): Promise<ToolEntryWrite> => {
    const stop = await gate(prior, { sent: estimate.sent, next: nextSend(prior) });
    if (stop === null) {
      const entry = await executeCall(offer, live, call, { signal: turn.signal, room: room - prefix });
      // A question the build died under never opened, and its failed entry would read as one the user closed. The
      // signal's own reason is the end the build reached, so the record keeps the ask unanswered.
      if (turn.signal.aborted && call.name === BUDDY_ASK_TOOL && entry.isError) {
        throw turn.signal.reason;
      }
      return entry;
    }
    gated.last = stop;
    return unrunCall(call, unrunRefusal(stop.reason));
  };
  // The backstop after a backend's round: it ends the turn on the stop a call met, or on one the round's last call
  // tripped. It also enforces the step's own round ceiling: past it the runtime would end the turn as its own error,
  // dropping every round's record and spend, so the gate stops the turn while it is still a success and the step stores
  // and charges before the build ends at the named step limit.
  let rounds = 0;
  const afterRound = async (): Promise<string | null> => {
    rounds += 1;
    const next = nextSend(backendCalls);
    gated.last = (await gate(backendCalls, { sent: estimate.sent, next })) ?? gated.last;
    estimate.sent += next;
    if (gated.last === null && rounds >= BUDDY_ROUNDS_MAX) {
      gated.last = { reason: roundCeilingReason("step"), stop: { end: "step-limit" } };
    }
    return gated.last?.reason ?? null;
  };
  const tools: ChatTurnInput["tools"] =
    definitions === undefined
      ? undefined
      : {
          offer: {
            definitions,
            // One step is one chat turn, so it carries the turn's own round budget — never the build's step cap.
            turnLimit: BUDDY_ROUNDS_MAX,
            // One at a time: the round's records and the ask slot assume the order the model wrote (D370).
            execute: serialCalls(async (call) => {
              const entry = await gatedCall(call, backendCalls);
              backendCalls.push(entry);
              live.stepSeen.push(...entry.seen);
              return { text: entry.result, isError: entry.isError };
            }),
            afterRound,
          },
        };
  // ONE turn value for both sends and the record: a retake drops the live arm only, and the record projects this very
  // value, so a projection that starts carrying `posture` reaches the wire and the record together.
  const request = turnInput(turn, {
    params,
    history: copy.history,
    cacheBreakpointDepth: copy.cacheBreakpointDepth,
    tools,
    buddyStep: step,
  });
  const send = (onDelta: ModelDeltaSink | undefined): Promise<ChatResult> => ctx.runChatTurn(onDelta === undefined ? request : { ...request, onDelta });
  let result: ChatResult;
  try {
    result = await send(turn.emitStream);
  } catch (err) {
    // A provider refusal the record can answer recovers here; every other throw is the build's — except one cut
    // stream, which the step retakes.
    const recovered = await recoverOverflow(turn, owned, { entries, err }, step);
    if (recovered !== undefined) {
      return recovered;
    }
    // A stream that ended mid-turn is resent ONCE, and only when no call of this step ran: the retry then repeats an
    // untouched request, where one whose calls ran would run their side effects again. The budget needs no second
    // check — the limit was weighed before this send, and a thrown turn charges nothing — and the retry's deltas are
    // dropped, because the console already printed the first attempt's partial text.
    if (!retakeable(err, backendCalls)) {
      throw err;
    }
    result = await send(undefined);
  }
  const calls = result.toolCalls ?? [];
  const usage = usageOf(result);
  await storeStep(turn, owned, { step, route, view, params, generation, definitions, copy, result, usage, backendCalls, request });
  await chargeSpend(ctx, owned.owner.ownerUserId, usage, turn.resolved.provider.metered);
  // The step's entries are stored and its spend charged, so its progress lands on the Den at once. A progress event
  // re-reads the transcript; a report before the write would show the step one beat late.
  await report();
  // The budget now holds the step's reported usage, so the gate weighs only what the next step would send: what this
  // step reported, as the check before a step reads it, plus the calls run since.
  estimate.sent = 0;
  estimate.copy = reportedTokens(usage);
  live.stepSeen.length = 0;
  const ran = [...backendCalls];
  // The batch runs in the order the model wrote it: a call after an ask is the model saying it wants the answer before
  // that call runs, so the ask waits where it stands (D370) — never moved to the end of the batch.
  for (const call of calls) {
    const entry = await gatedCall(call, ran);
    ran.push(entry);
    await appendLoopEntries(ctx.buddyDb, { owner: owned.owner, branchId: owned.session.id }, [entry], ctx.now());
    // A finished call is on the record before its report, so a long step's console grows call by call.
    await report();
  }
  const stop = gated.last?.stop;
  if (stop !== undefined) {
    return { continues: false, stop };
  }
  // A step the model stopped writing mid-turn is no reply: its cap ran out on the thinking, or on a call whose
  // arguments never completed, and `length` is the one normalized finish reason that says so. The build ends on the
  // named truncation and the user continues it, where the same record claimed a reply — often an empty one — before.
  if (stoppedForCap(calls, result.finishReason)) {
    return { continues: false, stop: { end: "truncated" } };
  }
  // A step that called anything goes on: the model reads its results — an answered question included — on the next
  // step. Only a step with no calls is the buddy's reply.
  return { continues: copy.restatement || calls.length > 0 || gated.last !== null };
}

// The last check of a run of failed checks at least BUDDY_FAILED_CHECKS_MAX long, or `undefined`. A passing check ends
// a run, so only failures in a row count.
function failedCheckRun(record: readonly BuddyLoopEntry[]): BuddyFailedCheck | undefined {
  const failing = failingChecks(record.flatMap((entry) => (entry.kind === "tool" ? entry.checks : [])));
  return failing.length >= BUDDY_FAILED_CHECKS_MAX ? failing.at(-1) : undefined;
}

// The checks after the last one that passed: the failures in a row.
function failingChecks(checks: readonly WorkbenchCheckRun[]): readonly WorkbenchCheckRun[] {
  return checks.slice(checks.findLastIndex((check) => check.exitCode === 0) + 1);
}

// The steps a build's record holds: one per assistant entry. This ONE definition is the count the build's end reports,
// the count its stop marker names (`${workloadId}:${steps}`) and the number the loop's next step is built from, so a
// step's trace ref and the build's end can never disagree.
function assistantSteps(record: readonly BuddyLoopEntry[]): number {
  return record.filter((entry) => entry.kind === "assistant").length;
}

// What the build has done so far, read from its own entries, and the estimate a limit stop inside a step weighed.
function buildResult(record: readonly BuddyLoopEntry[], metered: boolean, { end, estimate }: StepStop): BuddyBuildResult {
  const steps = record.filter((entry) => entry.kind === "assistant");
  return {
    end,
    reply: steps.at(-1)?.text ?? "",
    steps: steps.length,
    spend: spendOf(recordUsages(record), metered),
    failedCheck: end === "failed-checks" ? (failedCheckRun(record) ?? null) : null,
    limitEstimate: estimate ?? null,
  };
}

/** Report a build's stored progress to the Den's console. The message names the steps LANDED, one meaning for every
 *  report site: every report of one step carries the same number, and the zero-step opening report says "starting"
 *  rather than claiming the step about to run. A progress event re-reads the transcript, so the report is sent
 *  after the write it names. */
function reportProgress(report: ReportProgress, record: readonly BuddyLoopEntry[], metered: boolean): void {
  const progress = buildResult(record, metered, { end: "replied" });
  report({ message: progress.steps === 0 ? "starting" : `step ${String(progress.steps)}`, current: progress.spend.tokens });
}

// Why the build must stop before its next step, or `undefined` to run it. The workspace limit is weighed inside the
// step, because only the step knows what it would send.
function stopBefore(record: readonly BuddyLoopEntry[]): BuildStop | undefined {
  if (failedCheckRun(record) !== undefined) {
    return { end: "failed-checks" };
  }
  return assistantSteps(record) >= LOOP_STEPS_MAX ? { end: "step-limit" } : undefined;
}

// The build's row, begun with its opening entries on the first run. A rerun after a restart finds it and answers only
// the calls the dead run left open; a build a raised limit resumes is reopened, so the same build continues.
async function openBuild(
  ctx: BuddyContext,
  owned: OwnedSession,
  run: BuddyBuildRunParams,
  opening: { readonly preamble: () => Promise<string>; readonly react: RecordHostEvent },
): Promise<BuddyBuild> {
  const scope = { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id };
  const open = unansweredCalls(await selectLoopEntries(ctx.buddyDb, scope));
  const found = await selectBuild(ctx.buddyDb, owned.owner.ownerUserId, run.params.resumes ?? run.workloadId);
  if (found !== undefined) {
    if (found.outcome !== null) {
      await reopenBuild(ctx.buddyDb, owned.owner.ownerUserId, found.workloadId);
    }
    await appendLoopEntries(ctx.buddyDb, { owner: owned.owner, branchId: owned.session.id }, open, ctx.now());
    return { ...found, outcome: null, endedAt: null };
  }
  const { text } = run.params;
  await opening.react(owned.owner, { event: "build-started", record: run.workloadId });
  return await beginBuild(ctx.buddyDb, {
    owner: owned.owner,
    workloadId: run.workloadId,
    branchId: owned.session.id,
    preamble: opening.preamble,
    entries: text === null ? open : [...open, { kind: "user", text }],
    at: ctx.now(),
  });
}

// The companion event each end of a build raises, and what the familiar's model is told of why it ended. A limit stop
// raises its own event where the loop stops, because only the loop knows whether it was the warning or the limit itself.
const END_EVENT = {
  replied: { event: "landed", why: null },
  capped: null,
  "failed-checks": { event: "failed", why: "Its checks kept failing after every fix." },
  "step-limit": { event: "failed", why: "It ran out of steps before it finished." },
  // The provider failing is not the buddy's failure, so it sets no mood of its own.
  "provider-failed": null,
  // Nor is a reply its model stopped writing: the cut is the host's cap or the wire's, never the buddy's doing.
  truncated: null,
  // A build abandoned at its question told the user when the question opened; its end says nothing new.
  asked: null,
} as const satisfies Record<BuddyBuildResult["end"], { readonly event: BuddyEvent; readonly why: string | null } | null>;

/** Why a build ended, as the familiar's own model hears it, or `null` for an end that raises no event. */
export function buildEndWhy(end: BuddyBuildResult["end"]): string | null {
  return END_EVENT[end]?.why ?? null;
}

/** What sets one build apart for the familiar's model: the session it worked in, named by its user, and why it ended. */
export function buildDetail(sessionName: string, why: string | null): string {
  const where = `The build ran in the session named "${sessionName}".`;
  return why === null ? where : `${why} ${where}`;
}

// A build's end, keyed by the build: a rerun or a continue of the same build is the same end and says nothing new. A
// reply that leaves a plugin change to install raises the proposal instead of `landed`. The ask is read from the stored
// call, never from the reply's prose; a build that reached `replied` has no open ask, because the ask holds its turn
// until the answer lands.
async function recordEnd(
  react: RecordHostEvent,
  owned: OwnedSession,
  { end, model }: { readonly end: BuddyBuildResult["end"]; readonly model: ReactionModel & { readonly workloadId: string } },
): Promise<void> {
  const ended = END_EVENT[end];
  if (ended === null) {
    return;
  }
  await react(owned.owner, { event: ended.event, record: model.workloadId, detail: buildDetail(owned.session.name, buildEndWhy(end)) }, model);
}

// The admin's inactivity ceiling over a running build: once the user has been away past it, the build is cancelled
// through its own signal, so it lets go of its model call and its Worker and the buddy can sleep. The watch re-reads
// the user's last activity when it fires, so a user who did something in the meantime moves the deadline instead.
function watchCeiling(ctx: BuddyContext, agentUserId: UserId, workload: AbortSignal): Disposable & { readonly signal: AbortSignal } {
  const stop = new AbortController();
  let disposed = false;
  let disarm = (): void => undefined;
  const arm = async (): Promise<void> => {
    const row = await selectCompanion(ctx.db, agentUserId);
    const due = ceilingDueIn({
      lastActiveAt: row?.lastSeenAt ?? row?.hatchedAt ?? ctx.now(),
      ceilingMinutes: ctx.getEffectiveConfig().buddyIdleCeilingMinutes,
      now: ctx.now(),
    });
    if (disposed) {
      return;
    }
    if (due <= 0) {
      stop.abort(new DomainOperationError(BUDDY_OP_CODES.asleep, "the familiar went to sleep: its user was away past the inactivity ceiling"));
      return;
    }
    disarm = ctx.scheduleTimeout(watch, due);
  };
  // A failed read of the last activity ends the build rather than leaving it unwatched.
  const watch = (): void => {
    arm().catch((err: unknown) => {
      stop.abort(err);
    });
  };
  watch();
  return {
    signal: AbortSignal.any([workload, stop.signal]),
    [Symbol.dispose]: (): void => {
      disposed = true;
      disarm();
    },
  };
}

// A build's side effects (its reactions, and its end's line and notice) never fail it: whatever one throws is logged and
// the build goes on. Without this a fault after the build's end is stored would rewrite that end as failed and skip
// what follows it.
async function spared(ctx: BuddyContext, fields: Readonly<Record<string, string>>, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (err) {
    getLog(ctx.logger).error({ err, ...fields }, "buddy: a build's side effect failed; the build goes on");
  }
}

function sparedReactions(ctx: BuddyContext, react: RecordHostEvent): RecordHostEvent {
  return async (owner, hostEvent, model) => {
    await spared(ctx, { event: hostEvent.event, record: hostEvent.record }, async () => {
      await react(owner, hostEvent, model);
    });
  };
}

// The end a thrown build reached. A build its signal stopped still holds its ask when nothing answered it, and that is
// the end it reached: abandoned at a question, not cancelled. The record shows the ask on the wire that stores a
// step before its calls run; a backend that stores the step when its turn ends leaves it to the live run.
async function caughtEnd(ctx: BuddyContext, owned: OwnedSession, run: BuddyBuildRunParams, live: LiveRun): Promise<BuddyBuildOutcome> {
  if (!run.signal.aborted) {
    return "failed";
  }
  return live.diedAsking || (await sessionAsks(ctx.buddyDb, { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id })) ? "asked" : "cancelled";
}

/** One build, run by the `buddy-build` workload. */
export function createRunBuild(
  ctx: BuddyContext,
  runs: LiveRuns,
  memory: BuddyBuildMemory,
  recordEvent: RecordHostEvent,
): (run: BuddyBuildRunParams) => Promise<BuddyBuildResult> {
  const react = sparedReactions(ctx, recordEvent);
  return async (queued) => {
    const principal = await ctx.resolvePrincipal(queued.ownerUserId);
    const owned = await callerSession(ctx, principal, queued.params.sessionId);
    if (runs.has(owned.session.id)) {
      throw new DomainConflictError(BUSY_SESSION);
    }
    using ceiling = watchCeiling(ctx, owned.owner.agentUserId, queued.signal);
    const run: BuddyBuildRunParams = { ...queued, signal: ceiling.signal };
    const { resolved, intent } = await loopTurnRoute(ctx, principal, run.signal);
    const { metered } = resolved.provider;
    // The build's sampling intent: the familiar's preset through the one fold a chat turn uses, bound once per build
    // because the generation capability its gate reads is fixed for the run. Each send sizes its own reply cap on the
    // route it goes out on, so this view only shapes the preamble: the tool set and the recall budget.
    const view = await contextViewOf(ctx.db, owned.owner.agentUserId, resolved);
    const scope = { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id };
    const asked = (await selectLoopEntries(ctx.buddyDb, scope)).flatMap((entry) => (entry.kind === "tool" ? entry.asked : []));
    const built = { ownerUserId: owned.owner.ownerUserId, workloadId: run.params.resumes ?? run.workloadId };
    const live: LiveRun = {
      principal,
      owner: owned.owner,
      sessionId: owned.session.id,
      workloadId: built.workloadId,
      loaded: view.smallWindow ? new Set([...SMALL_WINDOW_CORE_COMMANDS, ...asked]) : undefined,
      stepSeen: [],
      pendingAsk: undefined,
      diedAsking: false,
      stepTrace: undefined,
      call: { seen: [], asked: [], ran: [], checks: [], verbatim: false },
    };
    runs.set(owned.session.id, live);
    try {
      const build = await openBuild(ctx, owned, run, {
        preamble: async () => {
          const companion = await selectCompanion(ctx.db, owned.owner.agentUserId);
          const voice = companion === undefined ? undefined : companionVoice(companion, ctx.now());
          // The build row is not written yet, so the session's latest build is the one before this; its preamble was
          // written as it began, so every answer since then is one the buddy has not heard.
          const previous = await selectLatestSessionBuild(ctx.buddyDb, scope);
          const head = (await selectSession(ctx.buddyDb, owned.owner.ownerUserId, owned.session.id)) ?? owned.session;
          const answers = await selectProposalAnswers(ctx.buddyDb, owned.owner.ownerUserId, head.headSnapshotId, previous?.createdAt ?? 0);
          return preambleText(voice, await memory.recall(owned.owner.ownerUserId, view.size), answers);
        },
        react,
      });
      // The opening entries are stored (a resume's answered calls included), so the Den reads the build's start at once.
      reportProgress(
        run.report,
        (await selectLoopEntries(ctx.buddyDb, scope)).filter((entry) => entry.seq > build.startSeq),
        metered,
      );
      const result = await runLoop(ctx, { owned, run, live, resolved, intent, metered, smallWindow: view.smallWindow, react }, build);
      await endBuild(ctx.buddyDb, built, result.end, ctx.now());
      const ending = { end: result.end, record: built.workloadId };
      await spared(ctx, ending, async () => {
        await recordEnd(react, owned, { end: result.end, model: { resolved, signal: run.signal, sessionId: owned.session.id, workloadId: built.workloadId } });
      });
      memory.scheduleExtraction(owned.owner, owned.session.id);
      await spared(ctx, ending, async () => {
        await notifyEnd(ctx, principal, owned.session.id, result.end);
      });
      return result;
    } catch (err) {
      await endBuild(ctx.buddyDb, built, await caughtEnd(ctx, owned, run, live), ctx.now());
      if (reportsFailure(err, run.signal)) {
        // A thrown build often threw from its model (a bad request, a refused step), so the line comes from the pool
        // rather than one more call to that model.
        await react(owned.owner, { event: "failed", record: built.workloadId });
        // The notice is the build's last side effect, never its ending: a refused notice must not replace the error
        // that ended it, which the workload row and the caller report.
        await spared(ctx, { end: "failed", record: built.workloadId }, async () => {
          await notifyEnd(ctx, principal, owned.session.id, "failed");
        });
      }
      throw err;
    } finally {
      runs.delete(owned.session.id);
    }
  };
}

// The kind each end of a build raises (D364). A build that leaves a plugin change to install raises the proposal
// instead of `landed`; a thrown build is `failed`, and a build the provider failed says its model could not be reached,
// never that it broke. A build a cut-off reply stopped says that and nothing more: its model answered, so neither the
// provider nor the build failed. A build that used every step the loop allows says exactly that: the ceiling stopped it,
// so it is no failed build. A build abandoned at its question raised `buddy-needs-input` when the question opened,
// so its end raises nothing new.
const END_KIND = {
  replied: "buddy-build-landed",
  capped: "buddy-cap-reached",
  "failed-checks": "buddy-build-failed",
  "step-limit": "buddy-step-limit",
  "provider-failed": "buddy-model-unreachable",
  truncated: "buddy-build-truncated",
  asked: "buddy-needs-input",
  failed: "buddy-build-failed",
} as const satisfies Record<BuddyBuildResult["end"] | "failed", NotificationType>;

type BuddyEndKind = (typeof END_KIND)[keyof typeof END_KIND] | "buddy-proposal-waiting";

async function repliedKind(ctx: BuddyContext, principal: Principal, session: BuddySession, end: keyof typeof END_KIND): Promise<BuddyEndKind> {
  if (end !== "replied") {
    return END_KIND[end];
  }
  return (await holdsProposal(ctx.buddyDb, principal.userId, session, holdsInstallOf(ctx, principal))) ? "buddy-proposal-waiting" : END_KIND.replied;
}

// Tell the buddy's user how the build ended. A switched-off instance raises nothing of the buddy (D362), and a session
// deleted mid-build raises nothing, because its row would open onto nothing. An `asked` end already told the user when
// its question opened, so it raises no second notice.
async function notifyEnd(ctx: BuddyContext, principal: Principal, sessionId: BuddyBranchId, end: keyof typeof END_KIND): Promise<void> {
  if (end === "asked" || !ctx.getEffectiveConfig().buddyEnabled) {
    return;
  }
  const session = await selectSession(ctx.buddyDb, principal.userId, sessionId);
  if (session === undefined) {
    return;
  }
  await ctx.emitNotification({ type: await repliedKind(ctx, principal, session, end), recipientUserId: principal.userId, sessionId });
}

// A thrown build the user learns of. A cancel and the user's own off toggle are the user's acts; a switched-off
// instance, a disabled account, a deleted buddy and a deleted session leave nobody to tell.
function reportsFailure(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted || err instanceof DomainNotFoundError) {
    return false;
  }
  return !(err instanceof DomainOperationError && BUDDY_UNAVAILABLE_CODES.has(err.code));
}

interface LoopRun {
  readonly owned: OwnedSession;
  readonly run: BuddyBuildRunParams;
  readonly live: LiveRun;
  readonly resolved: Resolved<typeof BUDDY_TASK>;
  /** The build's generation intent, folded from the familiar's preset once per build. */
  readonly intent: WordedIntent;
  readonly metered: boolean;
  readonly smallWindow: boolean;
  readonly react: RecordHostEvent;
}

/** Why a build stopped: its end, for a limit stop whether it was the warning or the limit itself, and for a limit stop
 *  inside a step the estimated tokens it weighed. */
interface BuildStop {
  readonly end: Exclude<BuddyBuildResult["end"], "replied">;
  readonly limit?: BuddyLimitStop["kind"];
  readonly estimate?: number;
}

/** How a step ended the build: a stop, or the buddy's reply. */
type StepStop = BuildStop | { readonly end: "replied"; readonly limit?: undefined; readonly estimate?: undefined };

// Whether a thrown turn is the one cut stream a step retakes: the reducer's `truncated` kind, the user did not cancel,
// and no call of this step ran — a retake then repeats an untouched request rather than replaying a call's side effects.
// `stepEnd` reads the cancel itself; here a cancelled turn is left to it so the end stays the signal's own.
function retakeable(err: unknown, ran: readonly ToolEntryWrite[]): boolean {
  return err instanceof ProviderError && err.kind === "truncated" && ran.length === 0;
}

// A step the model stopped writing mid-turn is no reply: its cap ran out on the thinking, or on a call whose arguments
// never completed, and `length` is the one normalized finish reason that says so. A step that called anything is not
// this case — it continues — so only a stepless reply turns into the named cut.
function stoppedForCap(calls: readonly ToolCallInput[], finishReason: ChatResult["finishReason"]): boolean {
  return calls.length === 0 && finishReason === "length";
}

// The end a provider error reaches, read from the error's typed kind and never its message. `truncated` is the stream
// itself ending mid-turn, and `max_output` is the model spending its whole output cap without writing anything: both are
// a reply that does not exist, so the build ends `truncated`, never claiming one and never blaming the provider.
// `provider-failed` is the provider down, overloaded or stalled, or refusing the connection's credentials, account or
// model, or a turn no route of the connection composes (`uncomposable`), which the user fixes on the connection. A
// prompt past the window is also the provider's refusal, but the record can fix it: the step compacts and sends again
// (`runStep`), and an overflow that reaches this far has nothing left to compact. A request the provider refused as malformed, and a refusal of the content, stay a failed build, so `null`.
function providerEnd(kind: ProviderErrorKind): Extract<BuildStop["end"], "provider-failed" | "truncated"> | null {
  switch (kind) {
    case "truncated":
    case "max_output":
      return "truncated";
    case "server":
    case "rate_limit":
    case "auth_failed":
    case "billing":
    case "model_unavailable":
    case "context_overflow":
    case "uncomposable":
      return "provider-failed";
    case "invalid":
    case "moderation":
    case "refused":
    case "forbidden":
    case "aborted":
    case "unknown":
      return null;
  }
}

// One step of the loop: `undefined` to run the next one, or the end it reached. A provider failure the user did not
// cause by cancelling ends the build in its own outcome; any other throw fails it.
async function stepEnd(turn: LoopTurn, owned: OwnedSession, live: LiveRun, tools: StepTools): Promise<StepStop | undefined> {
  try {
    const outcome = await runStep(turn, owned, live, tools);
    if (outcome.stop !== undefined) {
      return outcome.stop;
    }
    return outcome.continues ? undefined : { end: "replied" };
  } catch (err) {
    const end = !turn.signal.aborted && err instanceof ProviderError ? providerEnd(err.kind) : null;
    if (end === null) {
      throw err;
    }
    return { end };
  }
}

// The stops the loop checks before a step, asked again before each call inside one step and after each round a backend
// runs. A lost standing ends only the step: the standing check before the next step ends it as between steps. A run of
// failed checks ends the build here. The workspace limit does too, on the estimate, because the step's reported usage
// may still fit; the build's result keeps the estimate. An ask is no stop: it holds its call open until the answer lands.
function roundGateOf(ctx: BuddyContext, loop: LoopRun, record: () => Promise<readonly BuddyLoopEntry[]>): RoundGate {
  return async (calls, estimate) => {
    // A caller-owned loop stores each call as it runs, so a call already in the record is counted once.
    const stepIds = new Set(calls.map((entry) => entry.toolCallId));
    const checks = [
      ...(await record()).flatMap((entry) => (entry.kind === "tool" && !stepIds.has(entry.toolCallId) ? entry.checks : [])),
      ...calls.flatMap((entry) => entry.checks),
    ];
    if (failingChecks(checks).length >= BUDDY_FAILED_CHECKS_MAX) {
      return { reason: failedChecksReason(), stop: { end: "failed-checks" } };
    }
    try {
      await requireCallerAgent(ctx, loop.live.principal.userId);
    } catch (err) {
      if (err instanceof DomainOperationError) {
        return { reason: err.message };
      }
      throw err;
    }
    const { owner, session } = loop.owned;
    const budget = await workspaceBudget(ctx.buddyDb, owner.ownerUserId, session.id, loop.metered);
    const spent = { ...budget, spent: { ...budget.spent, tokens: budget.spent.tokens + estimate.sent } };
    const limit = limitStopOf(spent, estimate.next);
    return limit === null
      ? null
      : {
          reason: `the workspace limit: about ${String(estimate.sent + estimate.next)} estimated tokens this step would pass it`,
          stop: { end: "capped", limit, estimate: estimate.sent + estimate.next },
        };
  };
}

async function runLoop(ctx: BuddyContext, loop: LoopRun, build: BuddyBuild): Promise<BuddyBuildResult> {
  const { owned, run, live, resolved, intent, metered, smallWindow } = loop;
  const scope = { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id };
  const turn: LoopTurn = {
    ctx,
    principal: live.principal,
    resolved,
    intent,
    smallWindow,
    signal: run.signal,
    preamble: build.preamble,
    emitStream: run.emitStream,
  };
  const offer = strictTools(ctx);
  const record = async (): Promise<readonly BuddyLoopEntry[]> => (await selectLoopEntries(ctx.buddyDb, scope)).filter((entry) => entry.seq > build.startSeq);
  // The report a step makes once its entries are stored: the Den's progress event re-reads the transcript, so a report
  // sent after the write is what the user watches land.
  const report = async (): Promise<void> => {
    reportProgress(run.report, await record(), metered);
  };
  // Everything a step's tools share across the build; each step adds its own ref, which is the only part that changes.
  const tools: Omit<StepTools, "step"> = { offer, gate: roundGateOf(ctx, loop, record), report };
  for (;;) {
    await requireCallerAgent(ctx, live.principal.userId);
    const before = await record();
    const stop = stopBefore(before);
    if (stop !== undefined) {
      return await endedOn(loop, stop, build.workloadId, buildResult(before, metered, stop));
    }
    // The build row's workload id, not the run's: a build a raised limit resumes is the same build, so its trace and its
    // wire captures stay under the id its row was written with.
    const end = await stepEnd(turn, owned, live, {
      ...tools,
      step: { runId: build.workloadId, step: assistantSteps(before) + 1 },
    });
    if (end !== undefined) {
      return await endedOn(loop, end, build.workloadId, buildResult(await record(), metered, end));
    }
  }
}

// A limit stop raises its companion event where the loop stops, the warning or the limit itself. A build can stop at
// its limit again after a raise, so the steps it had stored name the stop: a stop inside a step and the stop before
// the next one weigh the same next send, so the same build stopping there again is the same stop.
async function endedOn(loop: LoopRun, stop: StepStop, workloadId: string, result: BuddyBuildResult): Promise<BuddyBuildResult> {
  if (stop.limit !== undefined) {
    const record = `${workloadId}:${String(result.steps)}`;
    await loop.react(loop.owned.owner, { event: stop.limit === "warning" ? "limit-warning" : "capped", record });
  }
  return result;
}

// A model call the user starts in the workspace is refused once the workspace has spent its limit.
async function requireRoom(ctx: BuddyContext, owned: OwnedSession, metered: boolean): Promise<void> {
  if (await workspaceLimitReached(ctx.buddyDb, owned.owner.ownerUserId, owned.session.id, metered)) {
    throw new DomainOperationError(BUDDY_OP_CODES.limitReached, "this workspace has reached its limit; raise the limit to go on");
  }
}

// Queue a build. The queue's one-active rule for the user's builds answers in the buddy's words.
async function startBuild(ctx: BuddyContext, principal: Principal, params: BuddyBuildRunParams["params"]): Promise<WorkloadRef> {
  try {
    return await ctx.startWorkload({ caller: principal, ownerId: principal.userId, mode: "singular", input: { kind: BUDDY_BUILD_WORKLOAD_KIND, params } });
  } catch (err) {
    if (err instanceof DomainConflictError) {
      const busy = new DomainConflictError(BUDDY_MESSAGES.building);
      busy.cause = err;
      throw busy;
    }
    throw err;
  }
}

/** Whether a build for `ownerUserId` may be queued at all: the reason it may not, or `null`. */
export function createAdmitBuild(ctx: BuddyContext): (ownerUserId: UserId | null) => Promise<string | null> {
  return async (ownerUserId) => {
    if (!ctx.getEffectiveConfig().buddyEnabled) {
      return BUDDY_MESSAGES.instanceOff;
    }
    return ownerUserId === null || (await ctx.findAgentPrincipal(ownerUserId)) === null ? "hatch your familiar first" : null;
  };
}

export function createLoopVerbs(
  ctx: BuddyContext,
  runs: LiveRuns,
): Pick<BuddyService, "send" | "compact" | "context" | "setContextSize" | "transcript" | "setLimit"> {
  return {
    send: async ({ principal, sessionId, text }: BuddySendParams): Promise<WorkloadRef> => {
      const owned = await callerSession(ctx, principal, sessionId);
      // A message that answers a question the build is holding resumes THAT build: the text becomes the ask call's
      // result, and nothing new is queued. A `null` text is a continue, never an answer.
      const live = runs.get(owned.session.id);
      if (live !== undefined && text !== null) {
        const ask = live.pendingAsk;
        if (ask !== undefined) {
          await stampSeen(ctx.db, owned.owner.agentUserId, ctx.now());
          // The question can end during the write (a cancel or the ceiling). Its answer belongs to no one then, so the
          // message takes the ordinary path and starts a build.
          if (ask.answer(text)) {
            return { id: live.workloadId };
          }
        }
      }
      // A build with no model, or one that makes no tool calls, is refused here rather than queued to fail.
      const resolved = await loopConnection(ctx, principal, new AbortController().signal);
      await requireRoom(ctx, owned, resolved.provider.metered);
      await stampSeen(ctx.db, owned.owner.agentUserId, ctx.now());
      // A continue after a limit stop resumes that same build; anything else starts a new one.
      const resumes = text === null ? await stoppedBuildOf(ctx.buddyDb, principal.userId, owned.session.id) : undefined;
      return await startBuild(ctx, principal, { sessionId, text, ...(resumes === undefined ? {} : { resumes: resumes.workloadId }) });
    },
    setLimit: async ({ principal, sessionId, limit }: SetBuddyLimitParams): Promise<WorkloadRef | null> => {
      const owned = await callerSession(ctx, principal, sessionId);
      await writeLimit(ctx.buddyDb, { owner: owned.owner, branchId: sessionId, limit, at: ctx.now() });
      const stopped = await stoppedBuildOf(ctx.buddyDb, principal.userId, owned.session.id);
      if (stopped === undefined) {
        return null;
      }
      const resolved = await loopConnection(ctx, principal, new AbortController().signal);
      if (await workspaceLimitReached(ctx.buddyDb, principal.userId, owned.session.id, resolved.provider.metered)) {
        return null;
      }
      return await startBuild(ctx, principal, { sessionId, text: null, resumes: stopped.workloadId });
    },
    compact: async ({ principal, sessionId }: BuddySessionParams): Promise<void> => {
      const owned = await callerSession(ctx, principal, sessionId);
      if (runs.has(owned.session.id)) {
        throw new DomainConflictError(BUSY_SESSION);
      }
      const signal = new AbortController().signal;
      const resolved = await loopConnection(ctx, principal, signal);
      await requireRoom(ctx, owned, resolved.provider.metered);
      const view = await contextViewOf(ctx.db, owned.owner.agentUserId, resolved);
      await compactSession({ ctx, principal, resolved, smallWindow: view.smallWindow, signal, preamble: "" }, owned, { trigger: "manual" });
    },
    context: async ({ principal, sessionId }: BuddyContextParams): Promise<BuddyContextView> => {
      const agentUserId = await requireCallerAgent(ctx, principal.userId);
      const owned = sessionId === undefined ? undefined : await callerSession(ctx, principal, sessionId);
      const view = await contextViewOf(ctx.db, agentUserId, await loopConnection(ctx, principal, new AbortController().signal));
      if (owned === undefined) {
        return { ...view, fill: null };
      }
      const scope = { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id };
      // The next step sends what the latest build's steps sent: its preamble and the offered tools beside the record.
      const preamble = (await selectLatestSessionBuild(ctx.buddyDb, scope))?.preamble ?? "";
      const prefix = stepPrefix(view.smallWindow, preamble, strictTools(ctx).definitions);
      return { ...view, fill: sendingTokens(await selectLoopEntries(ctx.buddyDb, scope), prefix) };
    },
    setContextSize: async ({ principal, tokens }: SetBuddyContextSizeParams): Promise<void> => {
      const agentUserId = await requireCallerAgent(ctx, principal.userId);
      await writeContextTokens(ctx.db, agentUserId, tokens, ctx.now());
    },
    transcript: async ({ principal, sessionId }: BuddySessionParams): Promise<readonly BuddyTranscriptEntry[]> => {
      const owned = await callerSession(ctx, principal, sessionId);
      return transcriptOf(await selectLoopEntries(ctx.buddyDb, { ownerUserId: owned.owner.ownerUserId, branchId: owned.session.id }));
    },
  };
}
