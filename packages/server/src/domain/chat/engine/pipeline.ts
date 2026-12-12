// The per-turn execution pipeline: pure orchestration of injected ops (no db/credentials/backend touch). It
// builds a TurnRequest from the assembly producer's output + SHAPE, calls the injected runChatTurn role,
// reduces the stream, and applies the history-budget fit. Returns a result the engine lifecycle persists.
//
// Order (read top to bottom in runTurnPipeline): BUILD (assemblePrompt) → SHAPE (string history + cache
// breakpoint) → CONVERT (the §3.5 wire plane: string bodies → content-parts) → FIT (history-budget tail,
// priced against the CONVERTED rows) → REQUEST (assemble the TurnRequest) → REDUCE (iterate runChatTurn,
// fan deltas, fold economics, then the tool-recurse loop on finishReason:"tool" up to toolRecurseLimit).
//
// CONVERT PRECEDES FIT and that order is load-bearing: the conversion is LOSSY on purpose (cards
// collapse to a stub, choices drop, display-only images become a marker), so fitting the pre-conversion
// bytes charged the budget for content the provider never receives — evicting real turns to make room for
// deleted ones, and overstating `fitUsedTokens`, which is the managed-compaction trigger.
//
// CONVERT ITSELF LIVES IN `substrate/wire-history.ts`, not here: the read verb's preview family
// (`previewContextFit`, `previewAssembly`) has to price the SAME converted rows this turn prices, or the
// transcript divider claims rows are out of context that the turn keeps. This file owns the ORDER; that
// module owns the conversion and the cost rule.
//
// Single-speaker core: output is pinned per-speaker/merged (no narrator, no scoped egocentric fold); the
// arbitration/auto-mode chunk extends this via the `shape` argument.

import type {
  AssembleContext,
  AssembledPrompt,
  AssemblePersona,
  ChatInjection,
  ChatReasoningPart,
  ChatSource,
  ContentSignatures,
  MessageView,
  PrefillHome,
  ProviderExecutedItem,
  ToolCallRecord,
  TurnKind,
} from "@orb/contracts/chat";
import type { AttachmentQuality, GenerationUsage, ModelDelta, ReasoningReplayMode, SystemRowFacts } from "@orb/contracts/inference";
import {
  costUsageOf,
  maxInputTokensOf,
  outputCeilingOf,
  projectGenerationUsage,
  reasoningMarkOf,
  reasoningReplayOf,
  roleLevelFor,
  SYSTEM_ROW_PLACEMENT,
  turnsLevelFor,
  WARNING_CODE,
} from "@orb/contracts/inference";
import type { CarryReasoning, UserIntent } from "@orb/contracts/preset";
import { DEFAULT_NAMES_BEHAVIOR } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type {
  ChatRunnerEvent,
  ChatTool,
  ChatToolExecution,
  ChatToolOffer,
  ChosenRoute,
  GenerationObservationCallback,
  Resolved,
  ResolvedWarning,
  ToolCallInput,
  TurnRoute,
  TurnStructured,
  WordedIntentOp,
} from "@orb/inference";
import {
  generationOf,
  generationReadOf,
  reasoningPartsFor,
  replayableReasoningParts,
  resolveCarryReasoning,
  supportsManagedCompaction,
  turnAttachmentVerdict,
  turnRouteOf,
  withPresetWindow,
} from "@orb/inference";
import type { CharacterId, ChatId, MessageId, PersonaId, WorldEntryId } from "@orb/kit/ids";
import { isAssistantPrefill } from "@orb/kit/injection";
import type { MacroRegistry, RandomSource, RowCharacterName, RowPersonaName } from "@orb/kit/macro";
import { globalMacroRegistry } from "@orb/kit/macro";
import { NO_SEATS } from "@orb/kit/message-author";
import { DEFAULT_PERSONA_NAME } from "@orb/kit/persona";
import { cleanPerSpeakerReply } from "@orb/kit/speaker-label";
import type { Clock } from "@orb/kit/time";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import { estimateTokens } from "@orb/kit/tokens";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";
import { applyReceivePostProcess } from "#primitives/post-process";
import { parseReasoningTags } from "#primitives/reasoning";
import type {
  ApplyPromptTransformsOp,
  BoundToolExecution,
  ChatToolExecFrame,
  ChatToolOps,
  EngineContext,
  LoadInlineReplyAssetIdsOp,
  OpenRegexPassOp,
  ReserveReceiptEventsOp,
  ResolveTurnImageUrlOp,
  RunChatTurnOp,
} from "../contract/engine-context.ts";
import { CHAT_OP_CODES, ChatOperationError, promptTransformAbortedError } from "../contract/errors.ts";
import type { PromptHistoryRegexEnv } from "../contract/regex.ts";
import type {
  DeliveredCue,
  DroppedAttachment,
  HistoryMacroNames,
  OrderedReplyImage,
  RegexNoticeEpisode,
  ReplyPartReceipt,
  TurnEconomics,
  TurnRequest,
  TurnSpeakerShape,
  TurnStreamChunk,
} from "../contract/results.ts";
import {
  buildHistoryBudget,
  buildPrompt,
  buildTurnMacroContext,
  fitCeiling,
  historyRoomTokens,
  macroRefusalsOf,
  resolveSequenceBreakers,
  shapeContextForSpeaker,
  shapeTurn,
  speakerCue,
  toShapeCanon,
  turnSpeakerNames,
  voiceContextForSpeaker,
} from "../substrate/assembly-access.ts";
import { cueReplayFor } from "../substrate/cue-replay.ts";
import { effectiveTurnIntent } from "../substrate/turn-intent.ts";
import {
  appendToolExchange,
  buildWireHistory,
  convertsToEmptyWireRow,
  dropEmptyWireRows,
  receivedToolExchangeMessages,
  replayToolMessageIds,
  shapeConvertFit,
} from "../substrate/wire-history.ts";

/** What `runTurnPipeline` consumes — the immutable assemble ctx + the loaded canon + the resolved connection
 *  + the turn axes. Stays UNEXPORTED (§7.4: an exported type belongs in `contract/`, and this is
 *  a pipeline-internal argument shape, not a domain contract). The engine's prose-less RECOVERY pass names it
 *  as `Parameters<typeof runTurnPipeline>[0]` — the same derive-from-the-function pattern `engine.ts` already
 *  uses for the RESULT (`Awaited<ReturnType<typeof runTurnPipeline>>`), so there is exactly one definition. */
interface RunTurnPipelineArgs {
  readonly logger: Logger;
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  readonly attachmentQuality?: AttachmentQuality | undefined;
  readonly passageCounter: EngineContext["passageCounter"];
  readonly onFitNotice: (notice: NonNullable<Awaited<ReturnType<typeof shapeConvertFit>>["notice"]>) => void | Promise<void>;
  readonly runChatTurn: RunChatTurnOp;
  readonly wordedIntent: WordedIntentOp;
  /** The turn's clock (`ChatContext.now`) — the pipeline's ONE time source, used to measure the reasoning
   *  stream window. Injected, never ambient: no `Date.now()` in a verb (determinism law). */
  readonly now: Clock;
  /** The turn PRNG (`ChatContext.prng`) the turn-stage macro context draws from. */
  readonly random: RandomSource;
  readonly openRegexPass: OpenRegexPassOp;
  /** The turn's record of host scripts a pass did not apply; the engine drains it. Absent on a run that tells the
   *  room nothing (an unpersisted draft). */
  readonly regexNotices?: RegexNoticeEpisode | undefined;
  /** Resolves a parsed message-image ref → a model-fetchable URL + its media kind, or null to drop it. */
  readonly resolveImageUrl: ResolveTurnImageUrlOp;
  readonly loadContentSignatures?: () => Promise<ReadonlyMap<MessageId, ContentSignatures>>;
  /** §8.8's `conversation` carry source: this chat's persisted replayable thinking, keyed by canon slot id.
   *  Injected (the domain holds no db handle) and LAZY — called only when the resolved rung is
   *  `conversation`, so a turn that carries nothing performs no read. */
  readonly loadReasoningParts: () => Promise<ReadonlyMap<MessageId, readonly ChatReasoningPart[]>>;
  /** This chat's stored provider-executed tool items, keyed by canon slot id. Read on every turn: whether they ride
   *  is the route's call, and a route that takes none still has to say what it dropped. */
  readonly loadProviderItems: () => Promise<ReadonlyMap<MessageId, readonly ProviderExecutedItem[]>>;
  /** This chat's stored reply cues, keyed by canon slot id — the prefix-bound carry's replay source
   *  (`substrate/cue-replay`). LAZY like the carry source: read only when a replay applies. */
  readonly loadCues: () => Promise<ReadonlyMap<MessageId, DeliveredCue>>;
  /** §6.7's INLINE-REPLY ORIGIN SET: for each canon slot of THIS chat, the asset ids whose `message_assets`
   *  link says the model emitted that picture inside that slot's own generation. It is the sole thing that
   *  lets `substrate/wire-history` ride an assistant row's picture back as an image part — an `/imagine`
   *  illustration on the same row class is stamped `illustration` and stays display-only. Injected (the
   *  domain holds no db handle) and LAZY, exactly like the carry source: CONVERT asks only when some
   *  assistant row actually carries an `asset:` span. */
  readonly loadInlineReplyAssetIds: LoadInlineReplyAssetIdsOp;
  /** The immutable assemble ctx (never mutated here). */
  readonly assembleContext: AssembleContext;
  readonly canon: readonly MessageView[];
  readonly connection: Resolved<"chat">;
  /** The host's `UserSettings.chat.customStoppingStrings`, folded into the request's stop set
   *  (Set-deduped after the preset's own stops). Absent/empty ⇒ the preset's params are untouched. */
  readonly extraStopSequences?: readonly string[] | undefined;
  readonly kind: TurnKind;
  readonly chatId: ChatId;
  /** A synthetic trailing user turn (regen/continue); null for a plain send. */
  readonly appendUserTurn?: string | null | undefined;
  /** `true` ⇒ {@link RunTurnPipelineArgs.appendUserTurn} is the CONTINUATION FALLBACK (the continue verb's
   *  nudge), kept only for wires that cannot continue a delivered assistant row — dropped here when this turn's
   *  prefill verdict is honored, so a continue delivers the partial row for the model to extend. See
   *  `TurnPrep.appendUserTurnIsContinuationFallback`. */
  readonly appendUserTurnIsContinuationFallback?: boolean | undefined;
  readonly groupNudge?: string | null | undefined;
  /** The per-speaker two-axis SHAPE, set by the group round driver. Absent falls back to the
   *  single-speaker core's pinned default (per-speaker/merged/no fold). */
  readonly shape?: TurnSpeakerShape | undefined;
  /** Fans one streamed delta out. Fire-and-forget — not on the durable-await path. The room's chat id is stamped by
   *  the one emit site that owns it (`engine.ts`), never here: a pipeline has no room of its own. */
  readonly onDelta: (delta: ModelDelta) => void;
  readonly signal: AbortSignal;
  /** Null means tool-use unwired (the byte-identical no-op). */
  readonly tools: ChatToolOps | null;
  /** Empty means no tools ride. */
  readonly attachedToolNames: readonly string[];
  /** TERMINAL wire tools for this turn (the R1 folded-extraction seam) — attached with `tool_choice:"auto"`
   *  and NEVER resolved/executed/recursed on. Their co-emitted calls come back on
   *  {@link TurnPipelineResult.terminalToolCalls}. Absent/empty ⇒ byte-identical to a turn without them (every
   *  turn but a folded-mode game's character turn). A turn may carry both these and `attachedToolNames`, so the two
   *  classes are partitioned by tool NAME at {@link attachTerminalTools} and every reader downstream is blind to the
   *  other class. */
  readonly terminalTools?: readonly ChatTool[] | undefined;
  /** A structured-output request for this turn (D79). The chat loop sets `tools`, never `responseFormat`; a structured
   *  consumer sets it, and {@link attachResponseFormat} always sends it. */
  readonly responseFormat?: ResponseFormat | undefined;
  readonly toolRecurseLimit: number;
  /** The principal-blind identity frame `executeToolCalls` receives. */
  readonly toolExecFrame: ChatToolExecFrame;
  /** The D50 PromptTransform apply op — applied at the `assembled_dynamic` point (end of BUILD, over
   *  the dynamic half only). Null/absent (unwired / no registrar) ⇒ the dynamic half passes through
   *  byte-identical (the engine threads `ChatContext.promptTransforms` straight through, `null` and all). */
  readonly applyPromptTransforms?: ApplyPromptTransformsOp | null | undefined;
  /** The per-chat macro name producer `toShapeCanon` resolves each history row's own macro stamps
   *  against; absent means empty maps (every row falls through to its speaker-default floor). */
  readonly historyMacroNames?: HistoryMacroNames | undefined;
  /** The per-turn user-macro RENDER registry (WAVE MU) — the BUILD section walk + the RECEIVE
   *  AI_OUTPUT/REASONING macro pass resolve user macros against it; absent ⇒ the process `globalMacroRegistry`
   *  (byte-identical). Closures — rides `TurnPrep`, never the serializable `AssembleContext`. */
  readonly macroRegistry?: MacroRegistry | undefined;
  /** The M2 keep-last-X card knob (parity-plus §3.5): the X most-recent card spans in the fitted history
   *  ride the wire FULL; every older card collapses to the deterministic `[card: title]` stub. ABSENT ≠ ZERO:
   *  absent ⇒ NO window (nothing contributed one — see {@link resolveFullCards}); `0` ⇒ immediate total
   *  collapse (the cache/budget-honest rpg default). Wired from the game config; the mechanism is
   *  feature-agnostic. */
  readonly cardKeepLastX?: number | undefined;
}

/** The wire speaker name for the human side of the turn — SHAPE's `speakers.user`, and (post-IMP-1) the
 *  self-label an impersonate draft is stripped of, so both act on exactly the same name. A persona-less voice
 *  human takes {@link DEFAULT_PERSONA_NAME}, the floor SHAPE and the macro layer give every unresolved human. */
function userSpeakerName(persona: AssemblePersona | null | undefined): string {
  return persona === null || persona === undefined ? DEFAULT_PERSONA_NAME : persona.name;
}

/** The historyMacroNames default when a caller supplies none — every row falls through to its own
 *  speaker-default/active-persona floor. */
const EMPTY_HISTORY_MACRO_NAMES: HistoryMacroNames = {
  characterNamesById: new Map<CharacterId, RowCharacterName>(),
  personaNamesById: new Map<PersonaId, RowPersonaName>(),
};

/** What the CONVERT seam gets when the §8.8 carry rung is below `conversation`: nothing to materialize, and
 *  no read performed to learn that. */
const EMPTY_REASONING_BY_MESSAGE: ReadonlyMap<MessageId, readonly ChatReasoningPart[]> = new Map<MessageId, readonly ChatReasoningPart[]>([]);

/** The pipeline product the engine persists — the reduced generation + the request + the fit offset. */
interface TurnPipelineResult {
  readonly toolSignatures: NonNullable<ContentSignatures["tools"]>;
  readonly imageSignatures?: readonly ContentSignatures["images"][number][];
  readonly request: TurnRequest;
  readonly content: string;
  readonly reasoning: string | null;
  /** The measured REASONING WINDOW in ms, summed over recursion depths — the live producer for
   *  `message_variants.metadata.$.reasoning_duration`, which the stats rollups read as `reasoningMs`.
   *  Null ⇒ the turn never reasoned (or the window had no positive width): absence, never a fabricated 0.
   *  See {@link reasoningClock} for exactly which window this is and why. */
  readonly reasoningMs: number | null;
  readonly economics: TurnEconomics | null;
  /** The cue SHAPE delivered ahead of this reply and its role, or null — stamped on the variant at commit. */
  readonly cue: DeliveredCue | null;
  readonly droppedCount: number;
  /** The kinds of USER-ATTACHED media the turn dropped because the route's `input` lacks them (or the asset no longer
   *  resolves), one warning each. A display-only image (a card's greeting picture, narrator media) is NOT a drop — it
   *  was never eligible to ride, so it must not raise the `image_dropped` warning. */
  readonly droppedKinds: ReadonlySet<DroppedAttachment>;
  /** The turn's cumulative tool exchange across every recursion depth. */
  readonly toolRecords: readonly ToolCallRecord[];
  /** §6.7 — the pictures the model emitted inside its own prose this turn, in arrival order, each carrying
   *  the (depth-rebased) reply offset it arrived at. RAW provider payloads: the engine materializes them
   *  through the SSRF-safe belt, stores them under the room HOST, splices the `![alt](asset:id)` spans and
   *  writes the `origin:"inline-reply"` links. Empty on every text-only turn, which is every turn whose
   *  preset did not ask for `replyMedia: "text+image"` on a model that produces images. */
  readonly replyImages: readonly OrderedReplyImage[];
  readonly toolEvents: ReadonlyMap<number, number>;
  readonly exchangeEnds: ReadonlyMap<number, number>;
  /** The calls the TERMINAL tools (R1) drew off this completion, or `null` when there is NO usable channel —
   *  the tools didn't ride (none requested / the connection can't carry wire `tools[]`), or the turn produced
   *  no terminal economics at all. An EMPTY array is the honest "they rode, the wire answered, and the model
   *  called nothing" — a quiet beat, distinct from `null`'s "run your own fallback". These are deliberately NOT
   *  folded into `toolRecords`: they were never executed, so a record would be a lie, and they must never reach
   *  a member-visible payload. */
  readonly terminalToolCalls: readonly ToolCallInput[] | null;
  /** The terminal tool NAMES that collided with a registry tool name and therefore never rode — empty
   *  on every ordinary turn. A collision makes the whole terminal channel unusable for this turn
   *  (`terminalToolCalls` is `null`), and this is the only thing that says WHY: the consumer's fallback would
   *  otherwise report "this wire cannot carry terminal tools", which is false — the wire was fine and a
   *  contributor re-spelled a name. Names, not a count, because the fix is per-declaration. */
  readonly terminalToolsCollided: readonly string[];
  /** True when tools were attached but the model's capability lacks tools support (ran tool-less). */
  readonly toolsUnsupported: boolean;
  /** The WI entries that fired this turn (budget-survived). */
  readonly worldInfoEntryIds: readonly WorldEntryId[];
  /** True when a `system`-placement guided steer fell back to a depth-0 injection (marker absent/disabled;
   *  §10 addendum / F8) — the engine emits `guided_placed_as_injection` off this. */
  readonly guidedPlacedAsInjection: boolean;
  /** The INFRA-originated honest-degrade codes this turn's runner raised (resolve/wire drops — D41), deduped
   *  across recursion depths and still in the INFRA vocabulary — the engine narrows them to chat's own bus
   *  warnings (`toChatWarning`) and emits one `warning` event per surfaced degrade. Distinct from the boolean
   *  capability-drop flags above: those are the DOMAIN's own gates, these are the runner's. */
  readonly runnerWarnings: readonly ResolvedWarning[];
  /** Every non-warning event the runner reported, in order across recursion depths and never deduped: the
   *  engine reads the room's notices off it and records all of it on the wire outcome. */
  readonly runnerEvents: readonly ChatRunnerEvent[];
  /** The id of the earliest message actually included in the assembled history this turn, or null. */
  readonly contextBoundaryMessageId: MessageId | null;
  /** The turn's TOTAL estimated context consumption (kept history + system prompt + reserved output) — the
   *  managed-compaction trigger reads this against `fitCeilingTokens` to decide whether usage crossed the
   *  threshold (mirrors what the fit reserved, so "85% used" means the same thing to both). */
  readonly fitUsedTokens: number;
  /** HOW `fitUsedTokens` was produced: `endpoint` when this route's tokenize endpoint measured the fit's texts,
   *  `quad-chars` when the number is the advisory floor, including a fit that fell back after the endpoint failed.
   *  Carried with the number so a guessed length never reads as a measured one. */
  readonly fitCountMechanism: TokenCountMechanism;
  /** The assembled system prompt's estimated cost, recorded on the reply for the next turn's pre-turn compaction
   *  check. Null off the agent-sdk api, the only route managed compaction runs on. */
  readonly systemTokens: number | null;
  /** The effective context ceiling the fit trims at — its system + history room plus the output reserve — or null when
   *  neither is finite (no trustworthy ceiling ⇒ managed compaction can't threshold ⇒ fit-drop only). */
  readonly fitCeilingTokens: number | null;
}

/** The history-budget reserve: the model window (soft-capped by the user's `maxContextTokens`), reserving
 *  the EFFECTIVE intent's output budget + the assembled system tokens. `intent.maxOutputTokens` is already
 *  MATERIALIZED to a concrete number by `runTurnPipeline` (never undefined here) and the reserve is held under
 *  the model's `output.maxTokens.max`, the cap `resolveChat` clamps the wire `max_tokens` to, so
 *  `reserveOutputTokens` is the SAME value the runner sends — the two-source divergence that dropped all
 *  history is closed. The cap is a ceiling only: an unset ask must NOT fall back to it (the slider ceiling / on
 *  a self-hosted vLLM the whole window), which reserved the entire context and starved history (amnesia). */
function fitBudget(args: RunTurnPipelineArgs, intent: UserIntent, systemTokens: number): ReturnType<typeof buildHistoryBudget> {
  const generation = generationOf(args.connection);
  return buildHistoryBudget({
    windowTokens: generation.context.window,
    // The stated input cap, when a tier stated one: it already excludes the reply, so the fit must not hold the
    // reserve out of it a second time.
    maxInputTokens: maxInputTokensOf(generation),
    // Context Size (ST `openai_max_context`): the user's soft ceiling. Unset ⇒ undefined ⇒ the fit's
    // `min(window, ∞)` resolves to the window, so context length and window line up by default.
    maxContextTokens: intent.maxContextTokens,
    // Materialized in `buildHistoryBudget` to a concrete response length, mirroring the runner's `max_tokens`.
    maxOutputTokens: intent.maxOutputTokens,
    systemTokens,
    outputCeiling: outputCeilingOf(generationReadOf(args.connection)),
  });
}

/**
 * THE REASONING WINDOW. `message_variants.metadata.$.reasoning_duration` had exactly one producer —
 * the SillyTavern import — while three live readers rolled it into `reasoning_ms` on three stats tables, so a
 * user's own reasoning-heavy turns were worth 0ms in their own stats and every rendered number was
 * archaeology. Nothing upstream reports the figure: OpenAI-compatible wires carry reasoning as DELTAS and no
 * backend sends a duration, so the only honest source is what the engine can WATCH.
 *
 * WHAT IS MEASURED: first reasoning delta → the moment the model starts answering (the first TEXT delta after
 * reasoning began), or the last reasoning delta when the stream never turns to prose. Deliberately NOT
 * turn-start → first-answer-token: that window also contains queueing, prefill and network, none of which is
 * thinking. A window that never closes above 0ms yields `null` (a single instant is not a duration) — absence
 * over a fabricated zero, the same posture the economics fields take.
 *
 * ONE-SHOT PER STREAM: once the answer starts, later reasoning deltas at the SAME depth do not reopen the
 * window (they belong to a continuation the wire does not distinguish); a tool-recursion's next depth gets its
 * own clock and the depths SUM, exactly as tokens do.
 */
function reasoningClock(now: () => number): {
  readonly onReasoningDelta: () => void;
  readonly onAnswerDelta: () => void;
  readonly elapsedMs: () => number | null;
} {
  let startedAt: number | null = null;
  let endedAt: number | null = null;
  let closed = false;
  return {
    onReasoningDelta: (): void => {
      if (closed) {
        return;
      }
      const t = now();
      startedAt ??= t;
      endedAt = t;
    },
    onAnswerDelta: (): void => {
      if (closed || startedAt === null) {
        return;
      }
      endedAt = now();
      closed = true;
    },
    elapsedMs: (): number | null => {
      if (startedAt === null || endedAt === null) {
        return null;
      }
      const span = Math.round(endedAt - startedAt);
      return span > 0 ? span : null;
    },
  };
}

function assertNever(chunk: never): never {
  throw new Error(`Unknown turn stream chunk: ${String(chunk)}`);
}

/** One depth's streamed text and reasoning as it arrives, so a stopped stream still says what it wrote, and the route
 *  its call was sent on: null until the selector chooses one, so a stop before then sent nothing. */
interface StreamedDepth {
  text: string;
  reasoning: string;
  reasoningMs: number | null;
  sentOn: ChosenRoute | null;
}

/** The recurse loop's running totals: every depth that completed, plus the depth in flight when it stopped. */
type RecurseLoopResult = Awaited<ReturnType<typeof runRecurseLoop>>;

/**
 * The provider stream stopped under the turn's own signal. Carries what the loop had: completed depths in full,
 * the depth in flight as streamed (`inFlight`, null when the stop landed between depths), and how many provider
 * calls completed (`completedCalls`), so the engine can tell whether the stopped call reported its own usage.
 * The engine decides what the stop means; the pipeline never classifies a reason.
 */
class StoppedRecurseLoop extends Error {
  readonly loop: RecurseLoopResult;
  readonly inFlight: StreamedDepth | null;
  readonly completedCalls: number;
  constructor(
    stopped: { readonly loop: RecurseLoopResult; readonly inFlight: StreamedDepth | null; readonly completedCalls: number },
    options: { readonly cause: unknown },
  ) {
    super("the turn's provider stream stopped mid-generation", options);
    this.name = "StoppedRecurseLoop";
    this.loop = stopped.loop;
    this.inFlight = stopped.inFlight;
    this.completedCalls = stopped.completedCalls;
  }
}

/** The estimated usage of the one provider call a stop cut short: no final chunk ever reported its own. `sentOn` is
 *  the route the call was sent on, which may be any route the connection offers, not its first; its price is that
 *  route's. */
export interface StoppedCallEstimate {
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly sentOn: ChosenRoute;
}

// The cut call reported no usage: its request priced as the turn's fit priced it, its output by what streamed, on the
// route it was sent on. A stop before the selector chose a route sent nothing, so it has no estimate.
function cutCallEstimate(inFlight: StreamedDepth | null, requestTokens: number): StoppedCallEstimate | null {
  if (inFlight === null || inFlight.sentOn === null) {
    return null;
  }
  return { tokensIn: requestTokens, tokensOut: estimateTokens(inFlight.text) + estimateTokens(inFlight.reasoning), sentOn: inFlight.sentOn };
}

/** Whether a reply's text holds prose. A stopped turn keeps its reply only then, and only then runs the receive pass on it. */
export function holdsReplyProse(content: string): boolean {
  return content.trim().length > 0;
}

/**
 * A turn stopped by its own signal mid-generation: `result` is what streamed, through the same receive
 * transforms a finished reply takes when it {@link holdsReplyProse}, and as streamed otherwise. `estimate`
 * prices the cut call; it is null when the stop landed between calls. `completedCalls` counts the provider calls that finished, so an observation beyond that count is
 * the cut call's own measured usage.
 */
export class StoppedTurn extends Error {
  readonly result: Awaited<ReturnType<typeof runTurnPipeline>>;
  readonly estimate: StoppedCallEstimate | null;
  readonly completedCalls: number;
  constructor(
    stopped: {
      readonly result: Awaited<ReturnType<typeof runTurnPipeline>>;
      readonly estimate: StoppedCallEstimate | null;
      readonly completedCalls: number;
    },
    options: { readonly cause: unknown },
  ) {
    super("the turn stopped mid-generation", options);
    this.name = "StoppedTurn";
    this.result = stopped.result;
    this.estimate = stopped.estimate;
    this.completedCalls = stopped.completedCalls;
  }
}

/** Run one step of the recurse loop; a throw under the aborted turn signal becomes the stop carrier. */
async function orStopped<T>(work: () => Promise<T>, signal: AbortSignal, stopped: () => ConstructorParameters<typeof StoppedRecurseLoop>[0]): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (signal.aborted && !(err instanceof StoppedRecurseLoop)) {
      throw new StoppedRecurseLoop(stopped(), { cause: err });
    }
    throw err;
  }
}

/** Drains the role's stream: text/reasoning deltas accumulate + fan out; the out-of-band `warning` and
 *  `runner_event` chunks collect for the engine (D41 — still in the infra vocabulary; the engine narrows them to
 *  chat's own); the terminal final chunk yields economics. The runner's final.content/reasoning (when given) are
 *  authoritative; accumulated deltas fall back. */
async function reduceStream(
  stream: AsyncIterable<TurnStreamChunk>,
  args: RunTurnPipelineArgs,
  // What this depth streamed so far, readable after the stream throws: a user Stop keeps it.
  streamed: StreamedDepth,
): Promise<{
  content: string;
  reasoning: string | null;
  economics: TurnEconomics | null;
  warnings: readonly ResolvedWarning[];
  events: readonly ChatRunnerEvent[];
  reasoningMs: number | null;
}> {
  let text = "";
  let reasoning = "";
  let economics: TurnEconomics | null = null;
  const events: ChatRunnerEvent[] = [];
  const warnings: ResolvedWarning[] = [];
  const clock = reasoningClock(args.now);
  for await (const chunk of stream) {
    switch (chunk.kind) {
      case "text":
        clock.onAnswerDelta();
        text += chunk.text;
        streamed.text = text;
        args.onDelta({ kind: "text", text: chunk.text });
        break;
      case "reasoning":
        clock.onReasoningDelta();
        reasoning += chunk.text;
        streamed.reasoning = reasoning;
        streamed.reasoningMs = clock.elapsedMs();
        args.onDelta({ kind: "reasoning", text: chunk.text });
        break;
      case "warning": {
        const { kind: _kind, ...warning } = chunk;
        warnings.push(warning);
        break;
      }
      case "runner_event":
        events.push(chunk.event);
        break;
      case "final":
        economics = chunk.economics;
        break;
      default:
        assertNever(chunk);
    }
  }
  const content = economics?.content ?? text;
  const finalReasoning = economics?.reasoning ?? (reasoning.length > 0 ? reasoning : null);
  return { content, reasoning: finalReasoning, economics, warnings, events, reasoningMs: clock.elapsedMs() };
}

/** Strips a per-speaker canon row down to only its own speaker's content: removes a leaked leading
 *  self-label and truncates any drift into a foreign seated character's line. Applied only on the per-speaker
 *  output path; merged/narrator output is left alone (its labels are the intended transcript).
 *
 *  IMP-1 layer 2b — WHO IS "SELF" DEPENDS ON THE TURN. An `impersonate` draft is the USER's next line, so
 *  the self is the PERSONA and every seated character is foreign. Running the assistant-turn configuration on it
 *  (self = the character, as the `shape`-less fallback did) inverts both halves: it quietly STRIPPED a
 *  leading `Seren:` off a line Seren had written and handed the character's words to the composer as the
 *  user's own — LAUNDERING the bleed rather than catching it (measured: 2/36 local generations,
 *  scripts/probes/impersonate) — while leaving the primary character out of the foreign-drift truncate,
 *  the one name most likely to appear. A leading all-seated-characters label survives on purpose: it is not
 *  truncatable (no preceding newline) and the composer is a REVIEW surface, so the user sees `Seren: …`
 *  and discards it. That is the deliberate divergence from ST, which DELETES the whole response
 *  (`cleanUpMessage` wrongName, script.js:6472) — ours keeps partial fill for review by design. */
function cleanPerSpeakerContent(content: string, args: RunTurnPipelineArgs): string {
  const ctx = args.assembleContext;
  if (args.kind === "impersonate") {
    const characterNames = (ctx.characters ?? [ctx.character]).map((c) => c.name);
    // The SAME name SHAPE stamped the user rows with, so the label the model was trained to echo is
    // exactly the label stripped here.
    return cleanPerSpeakerReply(content, userSpeakerName(ctx.activePersona), characterNames);
  }
  if ((args.shape?.output ?? "per-speaker") !== "per-speaker") {
    return content;
  }
  const speakerName = args.shape?.speakerName ?? ctx.character.name;
  const otherNames = (ctx.characters ?? []).map((c) => c.name).filter((name) => name !== speakerName);
  return cleanPerSpeakerReply(content, speakerName, otherNames);
}

/** The EPHEMERAL `PROMPT_HISTORY` leg's env for this turn (`assembly/history-regex`), or `null` when the
 *  host tier resolved no scripts at all — the leg then costs nothing and the shaped history is
 *  byte-identical. The env is deliberately built here, at BUILD time and not inside SHAPE, because the
 *  watchdog + the turn-stage macro context are the ENGINE's to supply; SHAPE stays pure. */
function promptHistoryEnv(ctx: AssembleContext, args: RunTurnPipelineArgs): PromptHistoryRegexEnv | null {
  const scripts = ctx.hostTierRegexScripts ?? [];
  if (scripts.length === 0) {
    return null;
  }
  return {
    scripts,
    macroCtx: buildTurnMacroContext({
      assembleCtx: ctx,
      model: args.connection.model,
      chatId: args.chatId,
      random: args.random,
      onWarn: (msg, warnErr) => getLog(args.logger).warn({ err: warnErr, macroWarn: msg }, "chat: macro budget/eval trip (D53)"),
      registry: args.macroRegistry,
    }),
    openRegexPass: args.openRegexPass,
    onScriptFailure: (scriptErr, script): void => {
      getLog(args.logger).warn(
        { err: scriptErr, pass: "prompt", findRegex: script.findRegex },
        "chat: host-tier regex script failed on the prompt-history leg — evicted for this build (D53 watchdog)",
      );
      args.regexNotices?.note("prompt_history", scriptErr, script, scripts);
    },
    room: ctx.hostTierRegexRoom ?? NO_SEATS,
    continuing: args.kind === "continue",
    // A turn reads the history once, so there is nothing to reuse; the memo serves repeated previews.
    memo: null,
  };
}

/** Applies fixed-order receive post-processing before the engine persists \{content, reasoning\}: <think>
 *  demux, then AI_OUTPUT regex, post-process, per-speaker clean, then REASONING regex. Each host-side regex
 *  runs under the injected ReDoS watchdog. */
function applyReceiveTransforms(
  reduced: { content: string; reasoning: string | null },
  args: RunTurnPipelineArgs,
  // THE ROUND'S SHAPED CTX, not `args.assembleContext` — the identity a host regex script's `{{char}}`
  // resolves against. The prompt pass (see `promptHistoryEnv`) has always used the shaped ctx, so a script
  // library that spelled `{{char}}` got the SPEAKING character on the prompt leg and the room's PRIMARY on
  // the reply leg: on a merged round voiced by Bran, one turn's `{{char}}` meant Bran going out and Aria
  // coming back. Both legs transform ONE round, the round's speaker is available to both, and the receive
  // path already knows the reply belongs to the speaker (`cleanPerSpeakerContent` strips `args.shape.
  // speakerName`), so the speaker is the only defensible answer for both.
  //   `USER_INPUT` is the deliberate exception and stays on the unshaped base ctx: it runs at SEND inside
  // `assembly/context` runSendAuthorTransforms, strictly BEFORE arbitration picks anyone, so there is no
  // round for it to be scoped to. Its `{{char}}` is the room's, and that is not a divergence to repair.
  ctx: AssembleContext,
): { content: string; reasoning: string | null } {
  const cfg = ctx.promptConfig;
  let content = reduced.content;
  let reasoning = reduced.reasoning;

  // <think> inline-reasoning fallback, gated on empty-native-reasoning + autoParse.
  const rp = cfg.reasoningParse;
  if (rp?.autoParse === true && (reasoning === null || reasoning.length === 0)) {
    const parsed = parseReasoningTags(content, { prefix: rp.prefix, suffix: rp.suffix });
    if (parsed !== null) {
      reasoning = parsed.reasoning;
      content = parsed.content;
    }
  }

  const scripts = ctx.hostTierRegexScripts ?? [];
  const macroCtx =
    scripts.length > 0
      ? buildTurnMacroContext({
          assembleCtx: ctx,
          model: args.connection.model,
          chatId: args.chatId,
          random: args.random,
          onWarn: (msg, warnErr) => getLog(args.logger).warn({ err: warnErr, macroWarn: msg }, "chat: macro budget/eval trip (D53)"),
          registry: args.macroRegistry,
        })
      : null;
  if (macroCtx !== null) {
    content = args.openRegexPass().execute({
      text: content,
      scripts,
      call: { pass: "save", target: "AI_OUTPUT", edit: false },
      ctx: macroCtx,
      onScriptFailure: (scriptErr, script): void => {
        getLog(args.logger).warn({ err: scriptErr, target: "AI_OUTPUT", findRegex: script.findRegex }, "chat: host-tier regex script failed (D53 watchdog)");
        args.regexNotices?.note("ai_output", scriptErr, script, scripts);
      },
    });
  }

  content = applyReceivePostProcess(content, cfg.postProcess);
  content = cleanPerSpeakerContent(content, args);

  if (macroCtx !== null && reasoning !== null) {
    reasoning = args.openRegexPass().execute({
      text: reasoning,
      scripts,
      call: { pass: "save", target: "REASONING", edit: false },
      ctx: macroCtx,
      onScriptFailure: (scriptErr, script): void => {
        getLog(args.logger).warn({ err: scriptErr, target: "REASONING", findRegex: script.findRegex }, "chat: host-tier regex script failed (D53 watchdog)");
        args.regexNotices?.note("reasoning", scriptErr, script, scripts);
      },
    });
  }

  return { content, reasoning };
}

// A stopped loop's receive pass: run only over a reply it keeps, so a script it skipped never names a reply never saved.
function receiveStopped(loop: RecurseLoopTotals, args: RunTurnPipelineArgs, ctx: AssembleContext): { content: string; reasoning: string | null } {
  const streamed = { content: loop.content, reasoning: loop.reasoning };
  return holdsReplyProse(loop.content) ? applyReceiveTransforms(streamed, args, ctx) : streamed;
}

/** The DRY sequence breakers as the literal strings the server compares, rendered against the speaking turn's macro
 *  context (`resolvedSequenceBreakers`). Every row that sends breakers gets them literal; an intent without breakers
 *  is returned by reference. */
function withLiteralBreakers(intent: UserIntent, ctx: AssembleContext, args: Pick<RunTurnPipelineArgs, "macroRegistry" | "random">): UserIntent {
  const breakers = intent.drySequenceBreakers;
  if (breakers === undefined) {
    return intent;
  }
  const literal = resolveSequenceBreakers(breakers, ctx, { registry: args.macroRegistry ?? globalMacroRegistry, random: args.random });
  const { drySequenceBreakers: _raw, ...rest } = intent;
  return literal.length > 0 ? { ...rest, drySequenceBreakers: [...literal] } : rest;
}

/** The D50 `assembled_dynamic` transform point: rewrite the BUILD output's DYNAMIC
 *  half only (the static/cache-stable half is untransformable — 03 §1.2). Absent op / zero registrants ⇒ the
 *  input is returned by reference (byte-identical). The vars env is the runtime fold cache off the immutable
 *  assemble ctx (a per-speaker SHAPE never changes `variableValues`). */
async function applyDynamicTransform(args: RunTurnPipelineArgs, built: AssembledPrompt): Promise<AssembledPrompt> {
  const apply: ApplyPromptTransformsOp | null | undefined = args.applyPromptTransforms;
  if (apply === undefined || apply === null) {
    return built;
  }
  // `Promise.resolve` wrap: biome's nursery `useAwaitThenable` mis-resolves the cross-package
  // `ApplyPromptTransformsOp` return as non-thenable (the documented `@orb/contracts` alias false positive);
  // the wrap makes the await unambiguously thenable without a suppression (a no-op on an already-Promise).
  const env = { chatId: args.chatId, vars: args.assembleContext.variableValues ?? {}, automationDepth: args.toolExecFrame.automationDepth };
  const outcome = await Promise.resolve(apply("assembled_dynamic", env, built.dynamic));
  // §5.14 — the BUILD-side half of the typed abort (the SEND-side half is `assembly/context.ts`). Same coded
  // refusal, thrown rather than swallowed: a D53 skip keeps the draft and the turn, an abort ends both.
  if (outcome.aborted) {
    throw promptTransformAbortedError(outcome, args.toolExecFrame.triggeredBy);
  }
  const dynamic: string = outcome.text;
  return dynamic === built.dynamic ? built : { ...built, dynamic };
}

/** THIS turn's prefill verdict, read off the route the turn is sent on ({@link TurnRoute}): a trailing assistant row is
 *  continued only where that route's model continues one and the route keeps the stamp beside the tools that ride with
 *  it, the fact the compose row `prefill-stamp-with-tools` holds on, so the pipeline and the turn's compose agree.
 *
 *  The verdict's loud half: a continuation that only the tools stood down carries the route's warning, so it never
 *  vanishes silently. A Continue raises the route's own drop, which names that action; any other turn whose authored
 *  tail prefill (an assistant injection at depth 0) was stood down raises the prefill's drop, which names no action
 *  the user did not take. The stand-down happens here, before compose, so compose's `prefill-stamp-with-tools` row
 *  never sees a chat turn's stamp and cannot raise the Continue's drop itself. A model that cannot continue at all stays
 *  quiet; the tools changed nothing there. */
function prefillVerdictOf(
  turn: TurnRoute,
  args: RunTurnPipelineArgs,
  inChatInjections: readonly ChatInjection[],
  presetSections: readonly ChatInjection[],
): { readonly honored: boolean; readonly warning: ResolvedWarning | null } {
  const { honored, warning } = turn.prefill;
  if (warning === undefined) {
    return { honored, warning: null };
  }
  if (args.kind === "continue") {
    return { honored, warning };
  }
  if (!inChatInjections.some(isTailPrefill)) {
    return { honored, warning: null };
  }
  const home = prefillHomeOf(inChatInjections, presetSections);
  return {
    honored,
    warning: { code: WARNING_CODE.tailPrefillSuppressedByTools, message: warning.message, ...(home === undefined ? {} : { prefillHome: home }) },
  };
}

function isTailPrefill(injection: ChatInjection): boolean {
  return isAssistantPrefill(injection.role, injection.depth);
}

/** Where the stood-down prefill was written, for the host's door: a section of the preset the turn ran, or one of the
 *  chat's own injections (a persisted row is the only `user` origin). The preset is named first when both hold one,
 *  since its section is in every chat the preset runs. A prefill from lore, a persona or a card's note names no home. */
function prefillHomeOf(inChatInjections: readonly ChatInjection[], presetSections: readonly ChatInjection[]): PrefillHome | undefined {
  if (presetSections.some(isTailPrefill)) {
    return "preset";
  }
  return inChatInjections.some((injection) => injection.origin === "user" && isTailPrefill(injection)) ? "chat" : undefined;
}

/** The preset's authored chain of thought (`reasoningSeed`) rides the turn WHOLESALE: the transports own every
 *  drop with their own notice (`prefill_reasoning_dropped`), so a stated seed never vanishes silently and the
 *  pipeline never pre-judges whether THIS turn has a continue row. */
function seedRideOf(intent: UserIntent): { readonly prefillReasoning?: string } {
  return intent.reasoningSeed === undefined ? {} : { prefillReasoning: intent.reasoningSeed };
}

/** SHAPE's synthetic trailing user row: the caller's, minus a CONTINUATION FALLBACK the prefill verdict makes
 *  wrong. A continue's nudge is the fallback spelling of "keep going" for a wire that cannot continue its own
 *  trailing row; where prefill IS honored, shipping it defeats the mechanism twice — the tail makes the
 *  delivered array end on USER (nothing left to continue), and it asks the model to write a NEW message
 *  resuming the old one instead of extending the row it already started. Only a tail the VERB declared a
 *  fallback is droppable: the recovery pass's narrative ask (`recover-narrative`) and the impersonate/response
 *  nudges are real instructions and clear the flag. */
function shapeTail(args: RunTurnPipelineArgs, prefillHonored: boolean): string | null {
  if (prefillHonored && args.appendUserTurnIsContinuationFallback === true) {
    return null;
  }
  return args.appendUserTurn ?? null;
}

/** The turn's two card-section shapes and its round cue. `layout` is what the system block renders (the named
 *  speaker's card under per-speaker scoped, the whole roster in fixed order under per-speaker merged and narrator);
 *  `voice` is who speaks, which every other pass reads `{{char}}` off. A roster-layout turn names its speaker only
 *  in the cue, so it always carries one: the round's own, or the per-speaker cue a single-speaker round or a
 *  regenerate lacks. Absent `shape` falls back to the single-speaker core, byte-identical. */
function speakerContexts(args: RunTurnPipelineArgs): {
  readonly layout: ReturnType<typeof shapeContextForSpeaker>;
  readonly voice: ReturnType<typeof voiceContextForSpeaker>;
  readonly cue: string | null;
} {
  if (args.shape === undefined) {
    return { layout: args.assembleContext, voice: args.assembleContext, cue: args.groupNudge ?? null };
  }
  const speaker = { ref: args.shape.speakerRef, output: args.shape.output, cardScope: args.shape.cardScope };
  const layout = shapeContextForSpeaker(args.assembleContext, speaker);
  const voice = voiceContextForSpeaker(args.assembleContext, speaker);
  return { layout, voice, cue: args.groupNudge ?? speakerCue(layout, voice) };
}

/** One line per assembly when the macro engine refused a macro while the prompt rendered, so a card whose text
 *  vanished leaves a trace. It names the card and the refusal code and never the expression: a card's macros are the
 *  owner's data (a refused `{{expr}}` renders empty, with no other signal). */
function logMacroRefusals(args: RunTurnPipelineArgs, diagnostics: Parameters<typeof macroRefusalsOf>[0]): void {
  const refusals = macroRefusalsOf(diagnostics);
  if (refusals.length > 0) {
    getLog(args.logger).warn({ chatId: args.chatId, refusals }, "chat: a macro was refused while the prompt rendered (it rendered empty or unchanged)");
  }
}

// The structured payload a turn asks its route for: its response format, when it sends one.
function structuredNeedOf(format: RunTurnPipelineArgs["responseFormat"]): TurnStructured | undefined {
  return format === undefined ? undefined : { format };
}

// The params the turn runs under: the preset's, with the host's stops joined on ({@link effectiveTurnIntent}) and its DRY
// breakers resolved to literals.
function turnIntentOf(input: RunTurnPipelineArgs, ctx: AssembleContext): UserIntent {
  return withLiteralBreakers(effectiveTurnIntent(input.connection, ctx.promptConfig.params, input.extraStopSequences ?? []), ctx, input);
}

/** Executes one single-speaker turn: BUILD → SHAPE → FIT → REQUEST → REDUCE. Pure orchestration of
 *  injected ops; persists nothing. */
export async function runTurnPipeline(input: RunTurnPipelineArgs): Promise<TurnPipelineResult> {
  const { layout, voice: ctx, cue } = speakerContexts(input);

  // FOLD — the effective generation params: the preset's `params`, and the host's custom stops joined onto its
  // stop set. This is the ONE value SHAPE (roleHandling), FIT (budget), and REQUEST (wire intent) read — never
  // `ctx.promptConfig.params` directly, so a preset's sampling/stop settings actually reach the wire.
  // MATERIALIZE the effective output length ONCE (the single source of truth): both FIT (fitBudget's
  // reserve) and the runner's wire `max_tokens` read `effectiveIntent.maxOutputTokens` from here — pinning
  // the reserve to exactly what the runner generates. Unset ⇒ the shared response-length default (NOT the
  // model's output-cap ceiling / window), so the fit-pass leaves history room instead of reserving it all.
  // STATED: a value whose control no offered route's model takes is removed here, before any reader (D68), so the seed,
  // the request and the reply row's recorded params never carry it. A value some route takes stays, so the selector can
  // send the turn to the route that carries it; the route it is sent on drops the rest with a warning.
  const effectiveIntent = turnIntentOf(input, ctx);
  let streamedText = "";
  let nextToolOrdinal = 0;
  let nextReceiptEvent = 0;
  const toolEvents = new Map<number, number>();
  const exchangeEnds = new Map<number, number>();
  const reserveReceiptEvents = (count: number): number => {
    const first = nextReceiptEvent;
    nextReceiptEvent += count;
    return first;
  };
  const reserveToolOrdinals = (count: number, events?: readonly number[], endEvent?: number): number => {
    const first = nextToolOrdinal;
    nextToolOrdinal += count;
    const event = events === undefined ? reserveReceiptEvents(count + 1) : 0;
    for (let index = 0; index < count; index += 1) {
      toolEvents.set(first + index, events?.[index] ?? event + index);
    }
    exchangeEnds.set(first, endEvent ?? event + count);
    return first;
  };
  // BUILD — the system-prompt halves + the after-history (in_chat) section splices — then the D50
  // `assembled_dynamic` PromptTransform point: rewrite the dynamic half only (static is untransformable).
  const built = buildPrompt(layout.promptConfig, layout, { registry: input.macroRegistry ?? globalMacroRegistry, random: input.random });
  logMacroRefusals(input, built.trace.macroDiagnostics);
  const assembled = await applyDynamicTransform(input, built);
  const inChatInjections: ChatInjection[] = [...(ctx.chatInjections ?? []).filter((i) => i.position === "in_chat"), ...assembled.afterHistory];

  // ROUTE — the route the selector sends this turn on, asked with the turn's own needs before its request exists. Every
  // pre-turn read below (the window and its fit, the turn cells SHAPE reads, the carry and replay facts, the attachment
  // verdicts, whether the tools and a continued row ride) is that route's, never the connection's first offered route.
  // The window rides every offered route: on a route whose request sets it (Ollama's native `num_ctx`), the effective
  // Max context, so the fit and the request read one value.
  // The turn's word lists expand here, once: the route is asked with the knobs they become, and the request sends that
  // same value, so the probe and the send weigh one set of knobs (D358).
  const sent = await input.wordedIntent(input.connection, effectiveIntent, turnSpeakerNames(ctx));
  const turn = turnRouteOf(withPresetWindow(input.connection, effectiveIntent.maxContextTokens), {
    params: sent,
    tools: offersTools(input),
    terminal: (input.terminalTools?.length ?? 0) > 0,
    continues: input.kind === "continue" || inChatInjections.some(isTailPrefill),
    prefillReasoning: seedRideOf(effectiveIntent).prefillReasoning,
    structured: structuredNeedOf(input.responseFormat),
  });
  const args: RunTurnPipelineArgs = {
    ...input,
    connection: turn.connection,
    onDelta: (delta) => {
      if (delta.kind === "text") {
        streamedText += delta.text;
      }
      input.onDelta(delta);
    },
  };

  // SHAPE — the wire history + the cache breakpoint.
  const speakers = {
    user: userSpeakerName(ctx.activePersona),
    assistant: args.shape?.speakerName ?? ctx.character.name,
  };
  // THE TURN'S PREFILL VERDICT — one value, two readers: SHAPE (keep an assistant@depth-0 injection at depth 0
  // and skip the continuation nudge) and {@link shapeTail} (drop the continue verb's fallback row).
  const { honored: prefillHonored, warning: prefillWarning } = prefillVerdictOf(turn, args, inChatInjections, assembled.afterHistory);

  // §8.8 REASONING CARRY — resolved HERE, once, off the ONE funnel policy (`resolveCarryReasoning`): SHAPE reads it
  // for the cue replay and the CONVERT step below for the carried thinking, both upstream of every wire call. The
  // warnings sink is deliberately a THROWAWAY: the backend's own `resolveChat` raises the drop on the turn stream,
  // and raising it twice would show the user two notices for one decision.
  const carryReasoning = resolveCarryReasoning(effectiveIntent, generationOf(args.connection), []);
  const cueReplay = await cueReplayFor(turn.systemRows, carryReasoning, args.loadCues);

  // REQUEST (conversion half) — the one seam where the shaped string body becomes content-parts (§3.5, the WIRE plane of the
  // content-class visibility registry): tokenize each row's spans, resolve USER-ATTACHMENT media refs by
  // the asset's kind — input.vision for images, input.video for mp4/webm/animated-gif; every other
  // embedded image is display-only and collapses to its marker (`ridesAsModelMedia`, whose §6.7 second arm
  // also rides back a picture the MODEL itself drew, per its own `message_assets` inline-reply link),
  // ride hidden/choices/unknown spans VERBATIM ({wire: full} — the model keeps its own memory), and collapse
  // card spans to the deterministic stub (except the M2 keep-last-X newest). This runs DOWNSTREAM of SHAPE
  // (a squashed system run joins with `\n\n` before tokenization — fences/tags survive the join) and of every string-body
  // regex pass (§3.9 pin: a promptOnly/AI_OUTPUT script sees the FULL card bytes; the stub replaces them for
  // the wire below it). All six connection modes consume the resulting ChatHistoryMessage[], so the collapse is
  // uniform per backend.
  // FIT — the history-budget tail, priced against the CONVERTED rows (the fitter used to run before
  // this conversion and charge card bodies and choice blocks the provider never receives). The read verb's
  // previews run this same sequence through the same substrate module — one conversion, one cost rule. The budget is
  // read first because the conversion drops an attachment no fit could keep.
  const systemTokens = estimateTokens([assembled.static, assembled.dynamic].join("\n\n"));
  const budget = fitBudget(args, effectiveIntent, systemTokens);
  const convertEnv: Parameters<typeof buildWireHistory>[0] = {
    attachmentVerdict: (mediaType) => turnAttachmentVerdict(turn, mediaType),
    attachmentRoomTokens: historyRoomTokens(budget),
    toolsOk: turn.carriesTools,
    carryToolReasoning: carryReasoning === "conversation",
    reasoningReplay: reasoningReplayOf(generationOf(args.connection)),
    resolveImageUrl: args.resolveImageUrl,
    cardKeepLastX: args.cardKeepLastX,
    canon: args.canon,
    // The `conversation` rung's source, read ONLY on that rung — the op is injected (the domain holds no
    // db handle) and lazy, so every other turn pays nothing for a feature it did not ask for.
    reasoningByMessage: carryReasoning === "conversation" ? await args.loadReasoningParts() : EMPTY_REASONING_BY_MESSAGE,
    providerItemsByMessage: await args.loadProviderItems(),
    loadInlineReplyAssetIds: args.loadInlineReplyAssetIds,
    contentSignaturesByMessage: await args.loadContentSignatures?.(),
  };

  // SHAPE → CONVERT → FIT, one home with the previews. The fit keeps the newest rows and places the new-chat marker at
  // their head. The oldest stored rows are trimmed before a second SHAPE only when the fitted request still overruns
  // the room AND its newest id-bearing row is a squash of several stored rows, and that trim is kept only when it
  // fits; any other overrun ships as fitted.
  const {
    shaped,
    fitted,
    kept: fitKept,
    fitBudget: deliveredBudget,
    notice,
    exceedsHardWindow,
    countMechanism,
  } = await shapeConvertFit({
    passage: { counter: args.passageCounter(args.connection, "turn"), system: [assembled.static, assembled.dynamic], signal: args.signal },
    canon: assembled.sendHistory ? toShapeCanon(args.canon, ctx, args.historyMacroNames ?? EMPTY_HISTORY_MACRO_NAMES, promptHistoryEnv(ctx, args)) : [],
    shape: (canon) =>
      shapeTurn({
        canon,
        appendUserTurn: shapeTail(args, prefillHonored),
        injections: inChatInjections,
        output: args.shape?.output ?? "per-speaker",
        cardScope: args.shape?.cardScope ?? "merged",
        scopedTargetId: args.shape?.scopedTargetId ?? null,
        namesBehavior: ctx.promptConfig.namesBehavior ?? DEFAULT_NAMES_BEHAVIOR,
        speakers,
        multiHuman: ctx.multiHuman === true,
        groupNudge: cue,
        cueReplay,
        // The level the turn runs: the preset's knob over the model's floor, composed in its one home.
        roleHandlingLevel: roleLevelFor(generationReadOf(args.connection), effectiveIntent.advanced?.roleHandling),
        assistantPrefill: prefillHonored,
        // The two system-row facts SHAPE's delivery rule reads (`assembly/shape` deliverSystemRows): a run that ends
        // the history needs `midConversationSystem`, a run inside it `historySystemRows`; the level decides whether a
        // legal slot is also required. On a model whose cells are estimated the level alone decides. Read through the
        // contract helper — never a second spelling of the capability field. Neither touches narrator canon rows
        // (owner ruling: group narration is the assistant's own voice).
        ...turnsLevelFor(generationReadOf(args.connection), effectiveIntent.advanced?.roleHandling),
        replayToolMessageIds: replayToolMessageIds(args.canon, turn.carriesTools),
        squashSystemMessages: effectiveIntent.advanced?.squashSystemMessages,
        // The room host's note frames (PROSE-1) rode onto the ctx at build; SHAPE frames the spliced injections.
        prose: ctx.prose,
        convertsToEmptyWireRow,
      }),
    convert: (rows) => buildWireHistory(convertEnv, rows),
    budget,
  });
  if (exceedsHardWindow) {
    throw new ChatOperationError(
      CHAT_OP_CODES.promptExceedsWindow,
      "The system prompt and newest messages exceed this model’s context window. Shorten the prompt or use a larger window.",
    );
  }
  if (notice !== null) {
    await args.onFitNotice(notice);
  }

  // The empty-row drop re-anchors the §8 breakpoint: it is a DEPTH from the end, which the fit's front-trim and
  // the marker's head row preserve for free and a mid-array drop does not (see `shiftBreakpoint`).
  const { kept, cacheBreakpointFromEnd } = dropEmptyWireRows(fitKept, shaped.cacheBreakpointFromEnd);
  const history = kept.flatMap((w) => [...(w.prefixRows ?? []), w.row]);
  // Total context consumption for the managed-compaction trigger: kept history + system + reserved output.
  // `fitted.usedTokens` is now the WIRE cost, so this is what the request actually weighs.
  const fitUsedTokens = fitted.usedTokens + systemTokens + budget.reserveOutputTokens;
  // The media verdicts fold over the KEPT rows only: an image on a row the fit dropped never reached the
  // request, and warning that the model could not see it would be a lie about this turn.
  const droppedKinds = new Set(kept.flatMap((w) => [...w.droppedKinds]));

  const baseRequest: TurnRequest = {
    onObservedResult: args.onObservedResult,
    attachmentQuality: args.attachmentQuality,
    connection: args.connection,
    chatId: args.chatId,
    // What the turn records as sent: the splice's own placed injections, which carry the chat's injections and the
    // world info seated beside them, where `assembled.afterHistory` holds only the preset's sections.
    prompt: { ...assembled, afterHistory: shaped.sentInjections },
    history,
    intent: effectiveIntent,
    sent,
    kind: args.kind,
    cacheBreakpointFromEnd,
    // The F-table "Adopt" row: the preset's tag pair rides ONLY when the user asked for auto-parse, so a
    // preset with the feature off changes nothing on any wire.
    ...(ctx.promptConfig.reasoningParse?.autoParse === true
      ? { reasoningTags: { prefix: ctx.promptConfig.reasoningParse.prefix, suffix: ctx.promptConfig.reasoningParse.suffix } }
      : {}),
    // The preset's authored chain of thought rides WHOLESALE: the transports own every drop with their own
    // notice (`prefill_reasoning_dropped`), so a preset that states a seed never loses it silently.
    ...seedRideOf(effectiveIntent),
    slopAllowNames: turnSpeakerNames(ctx),
    signal: args.signal,
  };

  // REDUCE + the tool-recurse loop. The two request-builder gates chain (they touch disjoint fields, and by
  // construction a turn sets tools OR responseFormat, never both — 04 §8).
  const attach = await attachTools(args, turn, baseRequest, { textOffset: () => streamedText.length, reserveToolOrdinals });
  // The REGISTRY names that actually rode this turn — the left half of the tool-identity partition.
  // Empty when no set resolved (unwired ops / no capability), which is exactly when nothing may execute.
  const registryNames: ReadonlySet<string> = new Set(attach.execute === null ? [] : args.attachedToolNames);
  const terminal = attachTerminalTools(args, turn, attach.request, registryNames);
  const structured = attachResponseFormat(args, terminal.request);
  // RECEIVE, applied once over the depth-cumulative text (prose flows across recursion depths into one variant).
  // A stopped loop takes the same pass over what it kept (`receiveStopped`), so a kept reply is stored as a finished one would be.
  const settle = (loop: RecurseLoopTotals, received: { content: string; reasoning: string | null }): TurnPipelineResult =>
    pipelineResult({
      loop,
      received,
      attach,
      terminal,
      structured,
      toolEvents,
      exchangeEnds,
      shaped,
      fitted,
      budget,
      deliveredBudget,
      fitUsedTokens,
      fitCountMechanism: countMechanism,
      args,
      ctx,
      droppedKinds,
      prefillWarning,
    });
  const finish = (loop: RecurseLoopTotals): TurnPipelineResult =>
    settle(loop, applyReceiveTransforms({ content: loop.content, reasoning: loop.reasoning }, args, ctx));
  try {
    return finish(
      await runRecurseLoop({
        args,
        request: structured.request,
        execute: attach.execute,
        reserveToolOrdinals,
        reserveReceiptEvents,
        terminalNames: terminal.names,
        carryReasoning,
      }),
    );
  } catch (err) {
    if (!(err instanceof StoppedRecurseLoop)) {
      throw err;
    }
    const estimate = cutCallEstimate(err.inFlight, fitted.usedTokens + systemTokens);
    throw new StoppedTurn({ result: settle(err.loop, receiveStopped(err.loop, args, ctx)), estimate, completedCalls: err.completedCalls }, { cause: err });
  }
}

/** Assemble the pipeline product from the loop's totals and the per-turn facts computed before it ran. */
function pipelineResult(input: {
  readonly loop: RecurseLoopTotals;
  readonly received: { readonly content: string; readonly reasoning: string | null };
  readonly attach: Awaited<ReturnType<typeof attachTools>>;
  readonly terminal: ReturnType<typeof attachTerminalTools>;
  readonly structured: ReturnType<typeof attachResponseFormat>;
  readonly toolEvents: ReadonlyMap<number, number>;
  readonly exchangeEnds: ReadonlyMap<number, number>;
  readonly shaped: Awaited<ReturnType<typeof shapeConvertFit>>["shaped"];
  readonly fitted: Awaited<ReturnType<typeof shapeConvertFit>>["fitted"];
  readonly budget: ReturnType<typeof buildHistoryBudget>;
  readonly deliveredBudget: Awaited<ReturnType<typeof shapeConvertFit>>["fitBudget"];
  readonly fitUsedTokens: number;
  readonly fitCountMechanism: TokenCountMechanism;
  readonly args: RunTurnPipelineArgs;
  readonly ctx: AssembleContext;
  readonly droppedKinds: ReadonlySet<DroppedAttachment>;
  /** The route's notice for an authored tail prefill the turn's tools stood down ({@link prefillVerdictOf}). */
  readonly prefillWarning: ResolvedWarning | null;
}): TurnPipelineResult {
  const {
    loop,
    received,
    attach,
    terminal,
    structured,
    toolEvents,
    exchangeEnds,
    shaped,
    fitted,
    budget,
    deliveredBudget,
    fitUsedTokens,
    fitCountMechanism,
    args,
    ctx,
    droppedKinds,
    prefillWarning,
  } = input;
  return {
    toolEvents,
    exchangeEnds,
    toolSignatures: loop.toolSignatures.toSorted((a, b) => (a.callOrdinal ?? 0) - (b.callOrdinal ?? 0)),
    request: structured.request,
    content: received.content,
    reasoning: received.reasoning,
    // The MEASURED window, not a transform of the text — the receive pass rewrites reasoning bytes
    // (regex scripts, the <think> demux) and none of that changes how long the model spent producing them.
    reasoningMs: loop.reasoningMs,
    economics: loop.economics,
    cue: shaped.cue,
    droppedCount: fitted.droppedCount,
    contextBoundaryMessageId: fitted.earliestKeptMessageId,
    fitUsedTokens,
    fitCountMechanism,
    systemTokens: supportsManagedCompaction(args.connection) ? deliveredBudget.systemTokens : null,
    fitCeilingTokens: fitCeiling(budget),
    droppedKinds,
    // Records from the pipeline's own recurse loop (an array wire) and from the offer's `execute` callback (a
    // backend that owns the loop) — mutually exclusive by construction, concatenated so persistence is
    // arm-agnostic.
    toolRecords: [...loop.records, ...attach.offerRecords]
      .toSorted((a, b) => (a.callOrdinal ?? 0) - (b.callOrdinal ?? 0))
      .map((record) => {
        if (received.content === loop.content) {
          return record;
        }
        const { textOffset: _offset, exchangeTextEnd: _end, ...rest } = record;
        return rest;
      }),
    replyImages: loop.replyImages,
    terminalToolCalls: terminalCallsOf(terminal.attached, loop.economics, loop.terminalCalls),
    terminalToolsCollided: terminal.collided,
    toolsUnsupported: attach.unsupported,
    worldInfoEntryIds: (ctx.wiTrace?.activated ?? []).map((e) => e.id),
    guidedPlacedAsInjection: ctx.guidedPlacedAsInjection === true,
    runnerWarnings: prefillWarning === null ? loop.warnings : [...loop.warnings, prefillWarning],
    runnerEvents: loop.events,
  };
}

/** Whether THIS turn offers tools it executes: names were gather-contributed AND the ops are wired. The route asks it
 *  before it chooses, so a turn that offers tools is sent where they ride. */
function offersTools(args: Pick<RunTurnPipelineArgs, "attachedToolNames" | "tools">): boolean {
  return args.attachedToolNames.length > 0 && args.tools !== null;
}

// Tools ride only when the turn offers them ({@link offersTools}) AND the turn's route carries them
// (`TurnRoute.toolsRide`) — offered-but-uncarried drops them (runs tool-less) and flags tools_unsupported. A
// tool-less request carries no tools field. The offer is BACKEND-NEUTRAL (D177): the
// resolved set as definitions, the round ceiling, and ONE `execute` callback over the ONE execute path.
// `@orb/inference` decides the delivery: an array wire declares them in `tools[]` and hands the calls back for
// `runRecurseLoop` to execute; the Agent SDK mounts them as an MCP server, owns the loop, and calls `execute` per
// invocation — which is why `offerRecords` accumulates the SAME ToolCallRecords the recurse loop would.
//
// THE AUTHORITY IS BOUND HERE, BEFORE THE REQUEST EXISTS (`ChatToolSet.prepareExecution`): the host Principal is
// resolved once and both loops run the bound executor. A failed lookup therefore rejects THIS await and fails the
// turn before the model is called, identically on every wire — never inside an SDK-driven handler, where the
// throw would reach the model as tool-result text and leave no record.
async function attachTools(
  args: RunTurnPipelineArgs,
  turn: TurnRoute,
  baseRequest: TurnRequest,
  counters: {
    readonly textOffset: () => number;
    readonly reserveToolOrdinals: (count: number, events?: readonly number[], endEvent?: number) => number;
  },
): Promise<{
  request: TurnRequest;
  execute: BoundToolExecution | null;
  unsupported: boolean;
  offerRecords: readonly ToolCallRecord[];
}> {
  const { textOffset, reserveToolOrdinals } = counters;
  if (args.tools === null || !offersTools(args)) {
    return { request: baseRequest, execute: null, unsupported: false, offerRecords: [] };
  }
  if (!turn.toolsRide) {
    return { request: baseRequest, execute: null, unsupported: true, offerRecords: [] };
  }
  // Resolved on the TURN HOST's shelf — the same identity the teaching contributions enumerated the
  // attach union from (`tctx.runAsUserId`). A guest in the room never pulls their own plugin's tools in, and
  // the host's copy of a plugin two people installed is the one that runs.
  const set = args.tools.resolveTools(args.toolExecFrame.runAsUserId, args.attachedToolNames);
  const execute = await set.prepareExecution(args.toolExecFrame);
  const offerRecords: ToolCallRecord[] = [];
  const offer: ChatToolOffer = {
    definitions: set.toToolDefinitions(),
    execute: (call) =>
      executeOfferedCall({
        execute,
        call,
        sink: offerRecords,
        turnId: args.toolExecFrame.turnId,
        textOffset: textOffset(),
        callOrdinal: reserveToolOrdinals(1),
      }),
    turnLimit: args.toolRecurseLimit,
  };
  return { request: { ...baseRequest, tools: { offer } }, execute, unsupported: false, offerRecords };
}

/** ONE backend-driven invocation through the ONE execute path: single call in, single record out. The record is
 *  kept for persistence (the pipeline's, never the backend's) and its serialized result + error flag go back to
 *  the backend that asked. The execute path always serializes a non-null result on the executed path — `null` is
 *  only the recurse loop's recorded-but-unexecuted case, which never rides this callback. */
async function executeOfferedCall(input: {
  readonly execute: BoundToolExecution;
  readonly call: Parameters<ChatToolOffer["execute"]>[0];
  readonly sink: ToolCallRecord[];
  readonly turnId: ChatToolExecFrame["turnId"];
  readonly textOffset: number;
  readonly callOrdinal: number;
}): Promise<ChatToolExecution> {
  const records = await input.execute([input.call]);
  const record = records[0];
  if (record === undefined) {
    throw new Error(`tool-use: executeToolCalls returned no record for ${input.call.name}`);
  }
  input.sink.push(...recordToolBoundary([record], { textOffset: input.textOffset, turnId: input.turnId, firstOrdinal: input.callOrdinal }));
  return { text: record.result ?? "", isError: record.isError };
}

/** The TERMINAL-tools request-builder gate (R1 — the folded state extraction). Structurally a sibling of
 *  {@link attachTools}, and deliberately NOT a mode of it: these tools are attached to the wire and then
 *  DELIBERATELY ABANDONED — no `ChatToolSet` is resolved, so {@link pivotCalls} returns null, the recurse loop
 *  breaks at depth 0, nothing is executed, no second model call is paid, and no `ToolCallRecord` is minted.
 *  The model's calls are read off the ONE completion instead ({@link terminalCallsOf}).
 *
 *  `tool_choice` is ALWAYS `"auto"` — never `"required"`, which measurably kills the prose (the spike's
 *  required arm returned narrative on 0/6 turns). The turn's narrative is the product; the state is the
 *  passenger, and a passenger may never crash the vehicle.
 *
 *  ELIGIBILITY is a CAPABILITY question, never a WIRE one (the honest degrade — the contributor is told by the
 *  `null` on the way back out), answered for the route the turn is sent on (`TurnRoute.terminalRides`):
 *   • the route must carry offered tools, the gate `attachTools` gives registry tools;
 *   • the route must CO-EMIT prose alongside those calls — a wire that answers `content: null` the moment tools ride
 *     (the local vLLM engine, measured 36/36) would trade the whole narrative for the passenger, and the passenger
 *     may never crash the vehicle. The contributor gates its own mount on the same capability fact; this is the
 *     route's truth, so it holds even if the turn ends up routed somewhere the contributor's resolve didn't predict.
 *  Ineligible ⇒ the request is byte-identical to a tool-less one and `attached:false` flows back, so the
 *  contributor runs its own fallback instead of silently losing state.
 *
 *  DELIVERY is not this gate's: the declarations ride the neutral `tools.terminal` field and `@orb/inference`
 *  places them — in the ARRAY wires' `tools[]` with `tool_choice:"auto"`, or on the Agent SDK as a deny-on-use
 *  MCP server (declared to the model, denied at the `PreToolUse` seam, never executed, never a second call).
 *  Same declarations in, same `[]`-vs-`null` channel back — the domain learns no backend concept, and a wire is
 *  never made ineligible for lacking one delivery shape.
 *
 *  THE PARTITION IS THE RETURNED NAME SET, and it is the only thing that answers "who owns this
 *  call". On the array wires both classes ride the ONE `tools` field, so a model that picks a terminal tool
 *  produces a call indistinguishable — by position, by field, by anything but its NAME — from a registry
 *  one; the loop's gate used to be "did a registry set resolve", which handed that call to the ordinary
 *  executor and paid a second model call for a passenger that must never be executed. {@link runRecurseLoop}
 *  and {@link terminalCallsOf} both read THIS set, so neither reader can ever see the other's class.
 *
 *  A COLLIDING DECLARATION NEVER RIDES, AND IT TAKES THE WHOLE CHANNEL WITH IT. A tool NAME is minted
 *  once, so a terminal declaration re-spelling a registry name is a contributor defect — shipping both would
 *  send the wire two declarations of one name (malformed) and make the partition unanswerable. The registry
 *  keeps the name (it is the class that EXECUTES; a dropped passenger degrades one fold, a mis-executed one
 *  runs an unowned side effect).
 *
 *  What changed is the OTHER half of that drop. Dropping the collided declaration and riding the SURVIVORS
 *  looked like a graceful degrade and was the one arm with no honest report: `attached:true` flowed back, the
 *  consumer took its folded path, and one plane of the fold was simply missing — no null, no reason, nothing
 *  outside this warn line. (A TOTAL collision was not honest either: it left `wanted` empty, which reads as
 *  "ineligible", so the consumer was told the wire could not carry terminal tools when the wire was fine.)
 *  So ANY collision makes the channel unusable for this turn: nothing is attached, `terminalToolCalls` comes
 *  back `null`, and `collided` NAMES what was refused. The consumer's own fallback round then captures every
 *  plane at the cost of one extra call — the same trade the `folded`→`cheap` fallback already makes, and
 *  strictly better than folding a half-set that silently loses a state write.
 *
 *  THE WARN SITS BEHIND THE ELIGIBILITY GATE. It used to fire before it, so every turn on a wire that never
 *  carries terminal tools logged the contributor's collision — noise on a path where nothing was going to
 *  ride anyway. */
function attachTerminalTools(
  args: RunTurnPipelineArgs,
  turn: TurnRoute,
  baseRequest: TurnRequest,
  registryNames: ReadonlySet<string>,
): { request: TurnRequest; attached: boolean; names: ReadonlySet<string>; collided: readonly string[] } {
  const requested = args.terminalTools ?? [];
  if (requested.length === 0 || !turn.terminalRides) {
    return { request: baseRequest, attached: false, names: new Set(), collided: [] };
  }
  const collided = requested.filter((tool) => registryNames.has(tool.name)).map((tool) => tool.name);
  if (collided.length > 0) {
    getLog(args.logger).warn(
      { chatId: args.chatId, collided },
      "chat: terminal tool declarations collided with registry tool names — the registry owns the name, so the whole terminal channel is withheld this turn",
    );
    return { request: baseRequest, attached: false, names: new Set(), collided };
  }
  const names: ReadonlySet<string> = new Set(requested.map((tool) => tool.name));
  return { request: { ...baseRequest, tools: { ...baseRequest.tools, terminal: requested } }, attached: true, names, collided };
}

/** The terminal channel's total read. The two arms carry DIFFERENT instructions to the consumer and the
 *  distinction has to survive every failure mode:
 *    • `null` — no usable channel. Either the tools never rode, OR the turn produced NO terminal economics
 *      chunk at all (an aborted/short-circuited stream, a runner that never reached its final chunk). The
 *      consumer must run its own fallback.
 *    • `[]`   — the wire DID deliver a completion and it carried zero tool calls: a genuine quiet beat.
 *  Collapsing the first case into `[]` is the dangerous read: it would report "the model chose to record
 *  nothing", suppress the fallback, and drop the turn's state with a cheerful log. So a null economics is
 *  reported as a missing channel, never as a quiet one. Extracted so the pipeline body stays under the
 *  cognitive-complexity cap.
 *
 *  The calls are the ones {@link runRecurseLoop} PARTITIONED OFF each depth — never a re-read of the
 *  final aggregate economics. Two things that re-read got wrong: it reported registry calls as terminal ones
 *  in a mixed turn, and `aggregateEconomics` keeps only the LAST depth's `toolCalls`, so a terminal call
 *  co-emitted with a registry call at depth 0 was silently dropped by the recursion it triggered. */
function terminalCallsOf(attached: boolean, economics: TurnEconomics | null, calls: readonly ToolCallInput[]): readonly ToolCallInput[] | null {
  if (!attached || economics === null) {
    return null;
  }
  return calls;
}

// A requested responseFormat always rides: the structured plan in `@orb/inference` decides how, and a model it
// cannot carry it on ends the turn with the typed violations before any call. There is no free-text fallback, because
// the app never reads model prose as structure. Absent responseFormat is the byte-identical no-op.
function attachResponseFormat(args: RunTurnPipelineArgs, baseRequest: TurnRequest): { request: TurnRequest } {
  return { request: args.responseFormat === undefined ? baseRequest : { ...baseRequest, responseFormat: args.responseFormat } };
}

// The system-row facts the route's role floor reads on this turn, composed as the floor composes them. A trailing note is
// never cued here: the recursion request's last row is a tool result.
function systemRowFactsOf(connection: Resolved<"chat">, intent: UserIntent): SystemRowFacts {
  const read = generationReadOf(connection);
  const knob = intent.advanced?.roleHandling;
  const { midConversationSystem, historySystemRows } = turnsLevelFor(read, knob);
  return { placement: SYSTEM_ROW_PLACEMENT[roleLevelFor(read, knob)], midConversationSystem, historySystemRows, cued: false };
}

// The recurse loop: finishReason:"tool" is the only pivot, never text-sniffing. The exchange is
// materialized from the records (arguments/result verbatim); streaming is continuous across depths on the
// one variant; usage aggregates into one economics row; at the limit, pending calls are recorded not
// executed (result:null — side effects the model can't narrate are worse than none). Records accumulate
// in-loop and persist once at commit, so a crash mid-loop loses the records with the generation.
async function runRecurseLoop(input: {
  readonly args: RunTurnPipelineArgs;
  readonly request: TurnRequest;
  /** The bound execute path, or null when no registry set rode (nothing may execute). */
  readonly execute: BoundToolExecution | null;
  /** The TERMINAL half of the tool-identity partition — {@link attachTerminalTools}'s name set. Calls
   *  in it are collected for the terminal channel and are structurally unreachable from the executor below. */
  readonly terminalNames: ReadonlySet<string>;
  readonly reserveToolOrdinals: (count: number, events?: readonly number[], endEvent?: number) => number;
  readonly reserveReceiptEvents: ReserveReceiptEventsOp;
  /** §8.8's RESOLVED carry rung. Above `off`, each depth's reasoning parts ride back on the NEXT leg's
   *  assistant row — the ST `promptIdx > lastUserIdx` fence made structural, because this loop IS the active
   *  tool chain and nothing older is reachable from here. BOTH live rungs behave identically in-loop: the
   *  `conversation`/`tool-chain` difference is what the HISTORY carries, not what the chain does. */
  readonly carryReasoning: CarryReasoning;
}): Promise<{
  content: string;
  reasoning: string | null;
  economics: TurnEconomics | null;
  records: readonly ToolCallRecord[];
  toolSignatures: NonNullable<ContentSignatures["tools"]>;
  terminalCalls: readonly ToolCallInput[];
  replyImages: readonly OrderedReplyImage[];
  warnings: readonly ResolvedWarning[];
  events: readonly ChatRunnerEvent[];
  reasoningMs: number | null;
}> {
  const { args, execute, terminalNames } = input;
  const replay = reasoningReplayOf(generationOf(args.connection));
  let history = input.request.history;
  let content = "";
  let reasoning: string | null = null;
  let economics: TurnEconomics | null = null;
  // The reasoning windows SUM across recursion depths, exactly as tokens do — each depth is its own
  // generation, and a turn that reasons at three depths spent all three windows thinking.
  let reasoningMs: number | null = null;
  const records: ToolCallRecord[] = [];
  const toolSignatures: NonNullable<ContentSignatures["tools"]> = [];
  // Collected AT THE DEPTH THEY WERE EMITTED: the aggregate keeps only the last depth's `toolCalls`, so a
  // terminal call co-emitted with a registry call would otherwise be erased by the recursion it triggered.
  const terminalCalls: ToolCallInput[] = [];
  // §6.7: the turn's inline pictures across every recursion depth. Each depth's `atChars` is an offset into
  // THAT depth's reply, and `content` is the depth-cumulative prose, so the offset is REBASED by the length
  // already accumulated — otherwise a picture emitted at depth 1 would splice into depth 0's text.
  const replyImages: OrderedReplyImage[] = [];
  // Deduped across depths: the same request-level degrade (a customParameters blob, a dropped knob) re-fires at
  // every recursion, but it is ONE degrade and the user gets ONE notice (the `image_dropped` "once" precedent).
  // KEYED ON THE WHOLE WARNING: the structured half now distinguishes two drops that share a code
  // (two different sampling knobs), so a code-keyed set would surface one of them and swallow the other.
  const warnings = new Map<string, ResolvedWarning>();
  // Concatenated in depth order and never deduped: the outcome record keeps each event as the runner reported it,
  // and the engine collapses repeats to one notice per code.
  const events: ChatRunnerEvent[] = [];
  let depth = 0;
  const totals = (): RecurseLoopTotals => ({
    content,
    reasoning,
    economics,
    records,
    toolSignatures,
    terminalCalls,
    replyImages,
    warnings: [...warnings.values()],
    events: [...events],
    reasoningMs,
  });
  for (;;) {
    // Sequential by design: each recursion depends on the previous depth's executed results.
    const contentStart = content.length;
    const streamed: StreamedDepth = { text: "", reasoning: "", reasoningMs: null, sentOn: null };
    const sent = history;
    const completedCalls = depth;
    const onRouteChosen = (chosen: ChosenRoute): void => {
      streamed.sentOn = chosen;
    };
    const reduced = withReplayableReasoning(
      await orStopped(
        () => reduceStream(args.runChatTurn({ ...input.request, history: sent, onRouteChosen }), args, streamed),
        args.signal,
        () => ({ loop: withInFlight(totals(), streamed), inFlight: streamed, completedCalls }),
      ),
      replay,
    );
    content += reduced.content;
    events.push(...reduced.events);
    for (const warning of reduced.warnings) {
      warnings.set(JSON.stringify(warning), warning);
    }
    if (reduced.reasoning !== null && reduced.reasoning.length > 0) {
      reasoning = (reasoning ?? "") + reduced.reasoning;
    }
    if (reduced.reasoningMs !== null) {
      reasoningMs = (reasoningMs ?? 0) + reduced.reasoningMs;
    }
    // THE PARTITION: this depth's calls split by tool identity before either reader sees them.
    const split = partitionToolCalls(reduced.economics, terminalNames);
    terminalCalls.push(...split.terminal);
    const calls = pivotCalls(execute, reduced.economics, split.registry);
    const receipt = captureReplyParts({
      economics: reduced.economics,
      calls,
      length: reduced.content.length,
      prefix: contentStart,
      reserveEvents: input.reserveReceiptEvents,
    });
    replyImages.push(...receipt.images);
    if (calls === null || execute === null) {
      economics = aggregateEconomics(economics, placedProviderItems(reduced.economics, args.toolExecFrame.turnId, undefined));
      break;
    }
    const firstOrdinal = input.reserveToolOrdinals(calls.length, receipt.callEvents, receipt.endEvent);
    economics = aggregateEconomics(economics, placedProviderItems(reduced.economics, args.toolExecFrame.turnId, firstOrdinal));
    toolSignatures.push(...toolDepthSignatures(calls, reduced.economics, args.toolExecFrame.turnId, firstOrdinal));
    if (depth >= args.toolRecurseLimit) {
      records.push(
        ...recordToolBoundary(calls.map(asUnexecutedRecord), {
          textOffset: content.length,
          turnId: args.toolExecFrame.turnId,
          firstOrdinal,
          calls,
          prefix: contentStart,
        }),
      );
      break;
    }
    // `Promise.resolve` wrap: biome's nursery `useAwaitThenable` does not carry the `execute === null` break above
    // into this line and reads the union as non-thenable (the same false positive `applyDynamicTransform` wraps
    // for); the wrap is a no-op on an already-Promise and keeps the await honest without a suppression.
    // A stop while the batch runs keeps the completed depths; the batch's own records never come back.
    const batch = await orStopped(
      () => Promise.resolve(execute(calls)),
      args.signal,
      () => ({ loop: totals(), inFlight: null, completedCalls: completedCalls + 1 }),
    );
    records.push(...recordToolBoundary(batch, { textOffset: content.length, turnId: args.toolExecFrame.turnId, firstOrdinal, calls, prefix: contentStart }));
    history = appendToolExchange(
      history,
      receivedToolExchangeMessages({
        content: reduced.content,
        records: batch,
        reasoning: carriedReasoning(reduced.economics, input.carryReasoning, replay),
        calls,
        economics: reduced.economics,
      }),
      systemRowFactsOf(args.connection, input.request.intent),
    );
    depth += 1;
  }
  return totals();
}

/** The recurse loop's product: every depth folded into one reply. */
interface RecurseLoopTotals {
  readonly content: string;
  readonly reasoning: string | null;
  readonly economics: TurnEconomics | null;
  readonly records: readonly ToolCallRecord[];
  readonly toolSignatures: NonNullable<ContentSignatures["tools"]>;
  readonly terminalCalls: readonly ToolCallInput[];
  readonly replyImages: readonly OrderedReplyImage[];
  readonly warnings: readonly ResolvedWarning[];
  readonly events: readonly ChatRunnerEvent[];
  readonly reasoningMs: number | null;
}

/** The completed depths plus what the depth in flight streamed. Its unfinished tool calls never arrived: they ride
 *  only the final chunk, so nothing here can carry one. */
function withInFlight(totals: RecurseLoopTotals, streamed: StreamedDepth): RecurseLoopTotals {
  const reasoning = streamed.reasoning.length > 0 ? (totals.reasoning ?? "") + streamed.reasoning : totals.reasoning;
  const reasoningMs = streamed.reasoningMs === null ? totals.reasoningMs : (totals.reasoningMs ?? 0) + streamed.reasoningMs;
  return { ...totals, content: totals.content + streamed.text, reasoning, reasoningMs };
}

/** §6.7 — one depth's inline pictures rebased onto the DEPTH-CUMULATIVE reply. `atChars` is an offset into
 *  this depth's own reply text, and the loop concatenates depths into one variant body, so every offset
 *  shifts by what came before. A picture whose wire carried no offset is pinned at this depth's TAIL (the
 *  honest "after everything it said here"), never at 0 — which would put it in front of prose it followed. */
function captureReplyParts(input: {
  readonly economics: TurnEconomics | null;
  readonly calls: readonly ToolCallInput[] | null;
  readonly length: number;
  readonly prefix: number;
  readonly reserveEvents: ReserveReceiptEventsOp;
}): ReplyPartReceipt {
  const { length, prefix, reserveEvents } = input;
  const images = input.economics?.replyImages ?? [];
  const calls = input.calls ?? [];
  const imageParts = images.map((image, index) => image.partOrdinal ?? index);
  const callParts = calls.map((call, index) => call.partOrdinal ?? images.length + index);
  const size = Math.max(-1, ...imageParts, ...callParts) + 1;
  const first = reserveEvents(size + 1);
  return {
    images: images.map((image, index) => ({ ...image, atChars: (image.atChars ?? length) + prefix, eventOrdinal: first + (imageParts[index] ?? index) })),
    callEvents: callParts.map((ordinal) => first + ordinal),
    endEvent: first + size,
  };
}

/** Splits ONE depth's model-emitted calls into the two tool classes by NAME — the ONE place the
 *  question "who owns this call" is answered, and the reason each reader below is blind to the other's class.
 *  A name in neither set is impossible on the wire (a model may only call what was declared) but is treated
 *  as REGISTRY: the registry executor is the arm that already refuses an unknown name, where the terminal
 *  channel would forward it to a consumer as state. */
function partitionToolCalls(
  economics: TurnEconomics | null,
  terminalNames: ReadonlySet<string>,
): { readonly registry: readonly ToolCallInput[]; readonly terminal: readonly ToolCallInput[] } {
  const calls = economics?.toolCalls ?? [];
  return { registry: calls.filter((call) => !terminalNames.has(call.name)), terminal: calls.filter((call) => terminalNames.has(call.name)) };
}

/** Recurses only when tools rode this request AND the finish reason says "tool" AND the depth's REGISTRY
 *  half holds ≥1 call; null means the turn is done. A completion whose only calls were terminal ends the
 *  loop at that depth — nothing to execute, and no second model call paid for a passenger. */
function pivotCalls(
  execute: BoundToolExecution | null,
  economics: TurnEconomics | null,
  registryCalls: readonly ToolCallInput[],
): readonly ToolCallInput[] | null {
  if (execute === null || economics?.finishReason !== "tool") {
    return null;
  }
  return registryCalls.length > 0 ? registryCalls : null;
}

/** A limit-hit pending call → the recorded-but-unexecuted record: full provenance, "requested, not run". */
function asUnexecutedRecord(call: ToolCallInput): ToolCallRecord {
  return {
    toolCallId: call.toolCallId,
    name: call.name,
    arguments: call.arguments,
    result: null,
    isError: false,
    durationMs: null,
  };
}

function recordToolBoundary(
  records: readonly ToolCallRecord[],
  input: {
    readonly textOffset: number;
    readonly turnId: ChatToolExecFrame["turnId"];
    readonly firstOrdinal: number;
    readonly calls?: readonly ToolCallInput[];
    readonly prefix?: number;
  },
): readonly ToolCallRecord[] {
  const { textOffset, turnId, firstOrdinal } = input;
  return records.map((record, index) => {
    const at = input.calls?.[index]?.atChars;
    return {
      ...record,
      textOffset: at === undefined ? textOffset : (input.prefix ?? 0) + at,
      turnId,
      callOrdinal: firstOrdinal + index,
      exchangeOrdinal: firstOrdinal,
      exchangeTextEnd: textOffset,
    };
  });
}

/** This depth's provider-executed items stamped with where they ran: the turn, and the exchange ordinal of the tool
 *  batch the same model call emitted (none for the answering call). The assembly puts each back in that batch's frame by
 *  the ordinal, which survives a hidden or deleted card where a count of the remaining batches would not. */
function placedProviderItems(economics: TurnEconomics | null, turnId: ChatToolExecFrame["turnId"], exchangeOrdinal: number | undefined): TurnEconomics | null {
  const items = economics?.providerItems;
  if (economics === null || items === undefined || items === null || items.length === 0) {
    return economics;
  }
  return { ...economics, providerItems: items.map((item) => ({ ...item, turnId, ...(exchangeOrdinal === undefined ? {} : { exchangeOrdinal }) })) };
}

function toolDepthSignatures(
  calls: readonly ToolCallInput[],
  economics: TurnEconomics | null,
  turnId: ChatToolExecFrame["turnId"],
  firstOrdinal: number,
): NonNullable<ContentSignatures["tools"]> {
  const reasoningParts = economics?.reasoningParts ?? [];
  return calls.flatMap((call, index) =>
    call.thoughtSignature === undefined && call.openrouter === undefined && reasoningParts.length === 0
      ? []
      : [
          {
            toolCallId: call.toolCallId,
            turnId,
            callOrdinal: firstOrdinal + index,
            ...(call.thoughtSignature === undefined ? {} : { thoughtSignature: call.thoughtSignature }),
            ...(call.openrouter === undefined ? {} : { openrouter: call.openrouter }),
            ...(reasoningParts.length === 0 ? {} : { reasoningParts: [...reasoningParts] }),
          },
        ],
  );
}

/** One depth's thinking as the parts a later call may replay ({@link replayableReasoningParts}): set on the depth's
 *  economics before any reader, so the in-chain carry, the tool frames a later turn replays and the stored variant all
 *  hold the same parts. */
function withReplayableReasoning<R extends { readonly economics: TurnEconomics | null }>(reduced: R, replay: ReasoningReplayMode): R {
  const { economics } = reduced;
  if (economics === null) {
    return reduced;
  }
  const parts = replayableReasoningParts(economics.reasoningParts ?? [], economics.reasoning ?? "", replay);
  return parts.length === 0 ? reduced : { ...reduced, economics: { ...economics, reasoningParts: parts } };
}

/** THE IN-CHAIN CARRY (§8.8): the depth's replayable thinking when the resolved rung is above `off`, else
 *  nothing. The parts are always PRODUCED (the wire records what the model emitted); this is the one place
 *  that decides whether they ride back, so `off` is a real "the model does not see its prior thinking", and
 *  {@link reasoningPartsFor} keeps plain thinking off a route that replays only signed thinking. */
function carriedReasoning(economics: TurnEconomics | null, carry: CarryReasoning, replay: ReasoningReplayMode): readonly ChatReasoningPart[] {
  return carry === "off" || economics === null ? [] : reasoningPartsFor(economics.reasoningParts ?? [], replay);
}

/** The earlier leg's citations shifted into the concatenated reply's frame: every span is an offset into the leg
 *  that produced it, and the stored reply is the two legs joined, so the prose now in front of them is the shift.
 *  The later leg needs none — it IS the tail. */
function shiftedSources(acc: TurnEconomics, next: TurnEconomics): readonly ChatSource[] {
  const shift = acc.content.length;
  return [
    ...(acc.sources ?? []).map((source) => ({
      ...source,
      atChars: source.atChars + shift,
      ...(source.endChars === undefined ? {} : { endChars: source.endChars + shift }),
    })),
    ...(next.sources ?? []),
  ];
}

/** Folds one depth's economics into the turn aggregate: counts/costs sum (absent stays absent), ttftMs is
 *  the first depth's, terminal reasons/model/window are the last depth's. The per-wire sidecar rides the
 *  `...next` spread with that last group ON PURPOSE: it is one call's RECEIPT (a session id, a warm-spare
 *  flag, the vendor that served it), not an accumulating count, and the legs of a tool loop may not even
 *  share a provider — summing across arms of a discriminated union would invent a turn that never ran. */
// Every depth's provider-executed items, in the order the depths ran: each one already names its depth.
function joinedProviderItems(acc: TurnEconomics, next: TurnEconomics): readonly ProviderExecutedItem[] {
  return [...(acc.providerItems ?? []), ...(next.providerItems ?? [])];
}

// The joined reply's scored tokens, leg after leg like its content; absent when no leg carried any.
function joinedLogprobs(acc: TurnEconomics, next: TurnEconomics): Pick<TurnEconomics, "logprobs"> {
  const joined = [...(acc.logprobs ?? []), ...(next.logprobs ?? [])];
  return joined.length === 0 ? {} : { logprobs: joined };
}

// Every leg's phrase-ban cuts, leg after leg; absent when no leg was cut.
function joinedWordCuts(acc: TurnEconomics, next: TurnEconomics): Pick<TurnEconomics, "wordCuts"> {
  const joined = [...(acc.wordCuts ?? []), ...(next.wordCuts ?? [])];
  return joined.length === 0 ? {} : { wordCuts: joined };
}

export function aggregateEconomics(acc: TurnEconomics | null, next: TurnEconomics | null): TurnEconomics | null {
  if (acc === null) {
    return next;
  }
  if (next === null) {
    return acc;
  }
  const usageLegs = [...(acc.usageLegs ?? []), ...(next.usageLegs ?? [])];
  const usage = projectGenerationUsage([...economicsLegs(acc), ...economicsLegs(next)]);
  const modelCalls =
    acc.modelCalls !== null && acc.modelCalls !== undefined && next.modelCalls !== null && next.modelCalls !== undefined
      ? acc.modelCalls + next.modelCalls
      : null;
  return {
    ...next,
    responseCache: undefined,
    ...usage,
    ...(usageLegs.length === 0 ? {} : { usageLegs }),
    modelCalls,
    content: acc.content + next.content,
    textSignatures: [...(acc.textSignatures ?? []), ...(next.textSignatures ?? [])],
    // The spans are offsets into the reply each leg produced, and the stored reply is the concatenation of
    // those legs: the earlier leg's citations shift by exactly the prose now in front of them, or the stored
    // spans point into the wrong part of the turn's own text.
    ...(acc.sources === undefined && next.sources === undefined ? {} : { sources: shiftedSources(acc, next) }),
    ...joinedWordCuts(acc, next),
    reasoning: [acc.reasoning ?? "", next.reasoning ?? ""].join("") || null,
    providerItems: joinedProviderItems(acc, next),
    ...joinedLogprobs(acc, next),
    ttftMs: acc.ttftMs ?? next.ttftMs ?? null,
  };
}

function economicsLegs(e: TurnEconomics): Parameters<typeof projectGenerationUsage>[0] {
  return e.usageLegs !== undefined && e.usageLegs.length > 0 ? e.usageLegs : [economicsUsage(e)];
}

function economicsUsage(e: TurnEconomics): GenerationUsage {
  return {
    tokensIn: e.tokensIn ?? null,
    tokensOut: e.tokensOut ?? null,
    reasoningTokens: e.reasoningTokens ?? null,
    reasoningTokenProvenance: reasoningMarkOf(e.reasoningTokens, e.reasoningTokenProvenance),
    cacheReadTokens: e.cacheReadTokens ?? null,
    cacheWriteTokens: e.cacheWriteTokens ?? null,
    servedModel: e.servedModel ?? null,
    tokenDetails: e.tokenDetails ?? null,
    ...costUsageOf(e.costUsd ?? null, e.costProvenance ?? "unrecorded", e.costDetails ?? null),
  };
}
