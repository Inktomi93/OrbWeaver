// The turn lifecycle shell. Single-speaker core: one resolved speaker per turn, no multi-speaker
// arbitration/auto-mode (the "who/how-many speaks" chunk wraps this). The tool-recurse loop is built in
// pipeline.ts (recurses on finishReason:"tool" up to toolRecurseLimit).
//
// Lifecycle (read top to bottom in executeTurn): acquire lock →
// emit turnStarted → load canon + next-seq → runTurnPipeline (assemble→shape→run→reduce→fit) → persist the
// canon + stats delta in one atomic batch → emit messageCommitted + turnCompleted → release lock. On any
// error after turnStarted: emit turnAborted then rethrow, never swallow. Pre-start refusals throw a coded
// ChatOperationError and emit nothing — UNLESS the caller already opened the client's turn slot
// (`TurnPrep.acceptedTurnId`, set by every verb that emits `turnAccepted`), in which case the refusal ALSO emits
// `turnAborted` to close it (`closePreStartRefusal`): the engine is the only party that knows `turnStarted`
// never fired, and an accepted-but-unresolved slot is a stuck Stop button. A turn nobody accepted (the
// founding `opening` turn — every other turn-starting verb accepts) keeps the historical bus-silent refusal,
// byte-identically.
//
// The chat bus emit, the per-member budget debit, and the per-turn host policy are not EngineContext ops —
// they're injected as engine deps wired at the entry composition root.

import type {
  AssembleContext,
  ChatReasoningPart,
  ChatWarning,
  ContentSignatures,
  DurableChatBusEvent,
  MessageView,
  PlainChatWarningCode,
  ProviderExecutedItem,
  RoomClaim,
  RpgTurnTranscriptMessage,
  TokenProvenance,
  TurnAbortReason,
  TurnGlobalVariables,
  TurnOutcome,
  VariantMetadata,
} from "@orb/contracts/chat";
import {
  buildIdentityNameContext,
  DEFAULT_MESSAGE_KIND,
  EMPTY_GENERATION_CAUSE,
  HIDDEN_TAG_BROKEN_CODE,
  OUTPUT_CAP_REACH,
  settingsAdjustedOf,
  VARIANT_METADATA_OUTPUT_CAP_KEY,
  VARIANT_METADATA_RATE_LIMIT_KEY,
  VARIANT_METADATA_REASONING_MS_KEY,
  VARIANT_METADATA_REASONING_REDACTED_KEY,
  VARIANT_METADATA_SYSTEM_FINGERPRINT_KEY,
  variantRunFactsOf,
} from "@orb/contracts/chat";
import type { CostUsage, GenerationUsageLeg, NormalizedFinishReason, ProviderId } from "@orb/contracts/inference";
import {
  estimatedCostOf,
  maxInputTokensOf,
  outputCeilingOf,
  projectGenerationUsage,
  unpricedCost,
  WARNING_CODE,
  windowForPreset,
} from "@orb/contracts/inference";
import type { ContinuePostfix, UserIntent } from "@orb/contracts/preset";
import {
  DEFAULT_COMPACT_INSTRUCTIONS,
  DEFAULT_COMPACTION_MODE,
  DEFAULT_CONTINUE_POSTFIX,
  MANAGED_COMPACT_DEFAULT_PCT,
  MANAGED_VERBATIM_TAIL,
} from "@orb/contracts/preset";
import type { ProseOverrides } from "@orb/contracts/prose";
import type { BatchStmt } from "@orb/db/query";
import { isConstraintViolation } from "@orb/db/query";
import { statementForOwner } from "@orb/db/wiring-owner";
import type { ChatRunnerEvent, HistoryMediaKind, Resolved, ResolvedWarning } from "@orb/inference";
import { GenerationObservationPersistenceError, generationReadOf, ProviderError, statedOnConnection, supportsManagedCompaction } from "@orb/inference";
import { concealsBrokenHiddenTag } from "@orb/kit/content";
import { causeChain } from "@orb/kit/error-message";
import type { DomainOperationDetail } from "@orb/kit/errors";
import type { AssetId, CharacterId, ChatId, ChatTurnId, HostOwnedAssetId, MessageId, ModelId, UserConnectionId } from "@orb/kit/ids";
import type { Logger } from "#foundation/observability";
import { getLog, withRequestSpan } from "#foundation/observability";
import type { GenerationObservationParent } from "#src/ports/chat.needs.ts";
import type { ChatAssemblyOps } from "../assembly/ops.ts";
import type { EngineContext, EngineContextInput, EngineDeps } from "../contract/engine-context.ts";
import { CHAT_OP_CODES, ChatNotFoundError, ChatOperationError } from "../contract/errors.ts";
import type { GenerationObservationSession, RetainedTurnStats } from "../contract/generation-observation.ts";
import type { TurnRetrievalWarningEpisode } from "../contract/memory.ts";
import { resolveToolRecurseLimit } from "../contract/metadata.ts";
import type {
  DeliveredCue,
  DroppedAttachment,
  HistoryMacroNames,
  PlacedInlineImage,
  ResolvedMediaRef,
  TurnEconomics,
  TurnEngine,
  TurnPersist,
  TurnPrep,
} from "../contract/results.ts";
import { KIND_TO_INTENT } from "../contract/results.ts";
import type { RpgTurnContext } from "../contract/rpg-turn.ts";
import {
  appendVariantStatements,
  buildCommittedMessageView,
  combineReasoning,
  continueVariantStatements,
  insertCanonMessageStatements,
  insertMessageAssetStatements,
} from "../persistence/canon-write.ts";
import { createGenerationObservationSession } from "../persistence/generation-observation.ts";
import { holdsLock, refreshLock, releaseLock, tryAcquireLock } from "../persistence/lock.ts";
import { loadInlineReplyAssetIds } from "../persistence/message-asset-links.ts";
import {
  loadCanonContentSignatures,
  loadCanonCues,
  loadCanonHistory,
  loadCanonProviderItems,
  loadCanonReasoningParts,
  loadChatRow,
  loadMaxMessageSeq,
  loadMessageView,
  loadRecordedSystemTokens,
  loadSlotTarget,
  loadVariableDeltas,
  readRetainedCanonContributions,
} from "../persistence/queries.ts";
import { prepareRetainedCanonStats } from "../persistence/retained-canon.ts";
import { runtimeVariablesUpdateStatement } from "../persistence/runtime-variables.ts";
import { abortKeepsStreamedText, registryAbortReason } from "../substrate/abort-cause.ts";
import { loadChatIdentityProducer } from "../substrate/chat-identity.ts";
import { isCoveredByCompaction } from "../substrate/compaction-coverage.ts";
import { continuedSignatureMetadata } from "../substrate/content-signatures.ts";
import { projectInlineReplyImages } from "../substrate/inline-reply-images.ts";
import { INLINE_REPLY_ORIGIN } from "../substrate/messages.ts";
import { projectRpgTranscript } from "../substrate/rpg-transcript.ts";
import { foldChain } from "../substrate/runtime-variables.ts";
import { appendStatsDeltas, assistantTurnDelta, canonMessageDelta, canonRowOf, swipeVariantDelta } from "../substrate/stats-delta.ts";
import type { StoppedCallEstimate } from "./pipeline.ts";
import { holdsReplyProse, runTurnPipeline, StoppedTurn } from "./pipeline.ts";
import { watchProviderWait } from "./provider-wait.ts";
import { resolveTurnNarrative } from "./recover-narrative.ts";
import { abortedOutcome, committedOutcome } from "./result.ts";
import { createStreamCap } from "./stream-cap.ts";

/** The engine's deps with the `assembly/` entries the turn pipeline and the pre-turn compaction run, injected by the
 *  composition root because `engine/` may not import `assembly/` (`domain-no-cross-subsystem`). */
interface TurnEngineDeps extends EngineDeps {
  readonly assembly: ChatAssemblyOps;
}

interface OwnedEngineDeps extends TurnEngineDeps {
  readonly compactionInFlight: Set<ChatId>;
}

/** The string spliced between a continue turn's existing variant tip and the newly-generated chunk. */
const CONTINUE_POSTFIX_DELIMITER: Record<ContinuePostfix, string> = {
  none: "",
  space: " ",
  newline: "\n",
  "double-newline": "\n\n",
};

/** The continuation delimiter this turn's resolved preset configures. Read off the immutable assemble ctx
 *  so the commit write and the mirror stats delta join through one home. */
function continuePostfixDelimiter(prep: TurnPrep): string {
  return CONTINUE_POSTFIX_DELIMITER[prep.assembleContext.promptConfig.continuePostfix ?? DEFAULT_CONTINUE_POSTFIX];
}

/** The shared economics subset (variant columns ∩ stats input). */
interface EconomicsCommon extends Pick<Parameters<typeof appendVariantStatements>[1]["variant"], "servedModel" | "tokenDetails" | "responseCache"> {
  readonly model: ModelId | null;
  readonly provider: ProviderId | null;
  readonly connectionId: UserConnectionId | null;
  readonly costProvenance: TokenProvenance;
  readonly tokensIn: number | null;
  readonly tokensOut: number | null;
  readonly tokenProvenance: TokenProvenance | undefined;
  readonly cacheReadTokens: number | null;
  readonly cacheWriteTokens: number | null;
  readonly costUsd: number | null;
}

function economicsCommon(e: TurnEconomics | null): EconomicsCommon {
  return {
    servedModel: e?.servedModel ?? null,
    tokenDetails: e?.tokenDetails ?? null,
    responseCache: e?.responseCache ?? null,
    model: e?.model ?? null,
    provider: e?.provider ?? null,
    connectionId: e?.connectionId ?? null,
    costProvenance: e?.costProvenance ?? "unrecorded",
    tokensIn: e?.tokensIn ?? null,
    tokensOut: e?.tokensOut ?? null,
    tokenProvenance: e?.tokenProvenance,
    cacheReadTokens: e?.cacheReadTokens ?? null,
    cacheWriteTokens: e?.cacheWriteTokens ?? null,
    costUsd: e?.costUsd ?? null,
  };
}

/** The loaded write target for an append-variant/continue turn, read pre-start. */
type SlotTarget = NonNullable<Awaited<ReturnType<typeof loadSlotTarget>>>;

function observationParentOf(chatId: ChatId, turnId: ChatTurnId, target: SlotTarget | null): GenerationObservationParent {
  return { chatId, turnId, sourceMessageId: target?.messageId ?? null, sourceVariantId: target?.selectedVariantId ?? null };
}

/** Re-reads a just-committed message's authoritative MessageView (append-variant/continue produce fields
 *  the in-memory insert params don't know, unlike a fresh slot). */
async function readCommittedView(ctx: EngineContext, messageId: MessageId): Promise<MessageView> {
  const view = await loadMessageView(ctx.db, messageId);
  if (view === undefined) {
    throw new Error(`message ${messageId} vanished mid-commit`);
  }
  return view;
}

/**
 * The variant's `metadata` sidecar for a LIVE generation. The column is a CLOSED shape
 * (`VariantMetadata`, §5.3c class 3) whose SQL rollup readers still address it BY PATH, so the live turn
 * builds the same ONE key the ST import writes and the three stats readers extract —
 * `VARIANT_METADATA_REASONING_MS_KEY`. Until this existed the key had a single producer
 * (the import), which is why `owner_stats.reasoning_ms` was pure archaeology: every turn this app generated
 * itself counted 0ms.
 *
 * THE SECOND KEY is the per-wire sidecar the runtime narrowed (`TurnEconomics.providerMetadata`). Its
 * two halves had both been built and neither was connected: the backends accumulated the vendor bag and the
 * closed union sat in contracts with no importer, so the ephemeral cache-creation split, the warm-spare
 * receipt and OpenRouter's upstream charge were collected once per turn and dropped. This is the join.
 *
 * THE THIRD KEY is the vendor's per-generation `system_fingerprint` (`TurnEconomics.systemFingerprint`). It is one
 * scalar, not a second sidecar: a top-level key rather than a field of a `providerMetadata` arm because every wire
 * that reports one spells it the same (`VARIANT_METADATA_SYSTEM_FINGERPRINT_KEY` in `contracts/src/chat/messages.ts`).
 * A turn whose wire reported none writes no key.
 *
 * THE REDACTION KEY marks a reply whose provider redacted its reasoning (`TurnEconomics.reasoningRedacted`), read back as
 * `MessageView.reasoningRedacted`.
 *
 * THE RATE-LIMIT KEY is the provider's warned-or-refused state for this reply (`TurnEconomics.rateLimit`), read back as
 * `MessageView.rateLimit`. A turn under no warning writes none.
 *
 * THE FOURTH KEY is the sources the turn CITED (`TurnEconomics.sources`). Citations have no reader and no
 * query today, so the sidecar is their home — the same home the ST import's parsed provenance blob uses —
 * and a key added here needs no DDL because the column's shape is the closed union both sides import. Spans
 * are offsets into THIS reply's text. A continuation's sidecar replaces its parent's wholesale, except the
 * sources: `continuedSignatureMetadata` keeps the parent's unchanged and shifts the continuation's by the
 * parent's length, as it shifts tool offsets, so every stored span reads against the whole stored content.
 *
 * Null (not `{}`) when the turn recorded NONE of them: an empty blob would make the column's "has a sidecar"
 * question a lie and costs a row of JSON for nothing. Takes the whole pipeline result rather than its parts
 * because the variant row and the live stats-mirror row MUST persist the IDENTICAL blob — they are
 * reconciled against each other, and two call sites assembling it separately is how they drift.
 */
function liveVariantMetadata(result: Awaited<ReturnType<typeof runTurnPipeline>>): VariantMetadata | null {
  const providerMetadata = result.economics?.providerMetadata;
  const systemFingerprint = result.economics?.systemFingerprint ?? null;
  const text = [...(result.economics?.textSignatures ?? [])];
  const images = [...(result.imageSignatures ?? [])];
  const tools = result.toolSignatures;
  const sources = result.economics?.sources;
  const sidecar: VariantMetadata = {
    ...(result.reasoningMs === null ? {} : { [VARIANT_METADATA_REASONING_MS_KEY]: result.reasoningMs }),
    ...(systemFingerprint === null ? {} : { [VARIANT_METADATA_SYSTEM_FINGERPRINT_KEY]: systemFingerprint }),
    ...providerStatementKeys(result.economics),
    ...(result.systemTokens === null ? {} : { systemTokens: result.systemTokens }),
    ...(text.length === 0 && images.length === 0 && tools.length === 0 ? {} : { contentSignatures: { content: result.content, text, images, tools } }),
    ...(providerMetadata === null || providerMetadata === undefined ? {} : { providerMetadata }),
    ...(sources === undefined ? {} : { sources }),
    ...(result.economics?.usageLegs === undefined ? {} : { usageLegs: [...result.economics.usageLegs] }),
    ...wordCutsKey(result.economics),
  };
  return Object.keys(sidecar).length === 0 ? null : sidecar;
}

// The phrase ban's cuts, host-plane: the room reads their counts off the sidecar, never the phrases.
function wordCutsKey(economics: TurnEconomics | null | undefined): VariantMetadata {
  const cuts = economics?.wordCuts;
  return cuts === undefined || cuts.length === 0 ? {} : { wordCuts: [...cuts] };
}

/** The sidecar keys for what the provider said about the reply itself: a redacted reasoning channel and a rate-limit
 *  warning. Each key is absent when the provider said nothing. */
function providerStatementKeys(economics: TurnEconomics | null | undefined): VariantMetadata {
  return {
    ...(economics?.reasoningRedacted === true ? { [VARIANT_METADATA_REASONING_REDACTED_KEY]: true as const } : {}),
    ...(economics?.rateLimit === undefined || economics.rateLimit === null ? {} : { [VARIANT_METADATA_RATE_LIMIT_KEY]: economics.rateLimit }),
  };
}

function observedResult(
  result: Awaited<ReturnType<typeof runTurnPipeline>>,
  legs: NonNullable<TurnEconomics["usageLegs"]>,
): Awaited<ReturnType<typeof runTurnPipeline>> {
  if (legs.length === 0 || result.economics === null) {
    return result;
  }
  const { responseCache: _aggregateCache, ...economics } = result.economics;
  return { ...result, economics: { ...economics, ...projectGenerationUsage(legs), usageLegs: [...legs] } };
}

/** The cut call's cost at the price of the route it was sent on, its estimated counts read as an uncached prompt: no
 *  provider reported the cache split of a call it never finished. */
function cutCallCost(estimate: StoppedCallEstimate, at: number): CostUsage {
  return estimatedCostOf(
    estimate.sentOn.features.pricing,
    {
      tokensIn: estimate.tokensIn,
      tokensOut: estimate.tokensOut,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: null,
      tokenDetails: null,
      cacheWriteTtl: null,
    },
    at,
  );
}

/** The cut call's usage leg: its estimated counts and cost on the route it was sent on, ended by `reason`. */
function cutCallLeg(prep: TurnPrep, estimate: StoppedCallEstimate, end: { readonly reason: TurnAbortReason; readonly at: number }): GenerationUsageLeg {
  return {
    tokensIn: estimate.tokensIn,
    tokensOut: estimate.tokensOut,
    tokenProvenance: "estimated",
    cacheReadTokens: null,
    cacheWriteTokens: null,
    reasoningTokens: null,
    reasoningTokenProvenance: "unrecorded",
    servedModel: null,
    tokenDetails: null,
    ...cutCallCost(estimate, end.at),
    model: prep.connection.model,
    provider: prep.connection.provider.id,
    route: estimate.sentOn.route,
    wire: null,
    observedAt: end.at,
    contextWindow: null,
    maxOutputTokens: null,
    modelCalls: 1,
    durationApiMs: null,
    ttftMs: null,
    finishReason: null,
    stopReason: null,
    terminalReason: end.reason,
    generationId: null,
  };
}

/** One token count with the cut call's estimate added. A completed call that reported no count leaves the sum unknown,
 *  never the estimate alone: the cost beside it refuses the same sum. */
function withCutCallCount(completed: number | null | undefined, completedCalls: number, cut: number): number | null {
  if (completedCalls === 0) {
    return cut;
  }
  return completed === null || completed === undefined ? null : completed + cut;
}

/** The turn's cost with the cut call added: the cut call's estimate alone when no call completed, else their sum, which
 *  is an estimate and is unrecorded when either part has no price. */
function withCutCallCost(e: TurnEconomics | null, completedCalls: number, cut: CostUsage): CostUsage {
  if (completedCalls === 0) {
    return cut;
  }
  if (cut.costProvenance === "unrecorded") {
    return cut;
  }
  if (e?.costUsd === null || e?.costUsd === undefined) {
    return unpricedCost("call-unpriced");
  }
  const costUsd = e.costUsd + cut.costUsd;
  return { costUsd, costDetails: { totalUsd: costUsd }, costProvenance: "estimated" };
}

/**
 * A kept stopped reply's economics. `reason` is what cut it, stored as the reply's terminal reason in the abort
 * vocabulary the outcome ring already writes: `user` for the caller's Stop, `shutdown` for the server closing.
 * No provider finish arrived, so the normalized finish stays null. The cut call's own finish never arrived, so the last completed call's finish
 * words are dropped rather than left describing a call that is not the reply's end. Without its measured usage
 * the cut call is added as an estimate: the counts read `estimated`, and the cost is the cut call's priced estimate
 * plus the completed calls' cost, `estimated`, or unrecorded when a part of the spend has no price. The cut call also
 * joins the usage legs after the completed calls' measured ones, so the stats, which count a reply's legs, count every
 * billed call. The connection
 * stamps the reply as a finished one would be stamped, since a stop on the first call has no final chunk to carry them.
 */
function stoppedResult(
  result: Awaited<ReturnType<typeof runTurnPipeline>>,
  prep: TurnPrep,
  cut: { readonly estimate: StoppedCallEstimate | null; readonly completedCalls: number; readonly at: number },
  reason: TurnAbortReason,
): Awaited<ReturnType<typeof runTurnPipeline>> {
  const e = result.economics;
  const stamped: TurnEconomics = {
    ...e,
    content: e?.content ?? result.content,
    model: e?.model ?? prep.connection.model,
    provider: e?.provider ?? prep.connection.provider.id,
    connectionId: e?.connectionId ?? prep.connection.connectionId,
    finishReason: null,
    stopReason: null,
    terminalReason: reason,
    toolCalls: null,
  };
  const { estimate } = cut;
  if (estimate === null) {
    return { ...result, economics: stamped };
  }
  return {
    ...result,
    economics: {
      ...stamped,
      tokensIn: withCutCallCount(e?.tokensIn, cut.completedCalls, estimate.tokensIn),
      tokensOut: withCutCallCount(e?.tokensOut, cut.completedCalls, estimate.tokensOut),
      tokenProvenance: "estimated",
      ...withCutCallCost(e, cut.completedCalls, cutCallCost(estimate, cut.at)),
      usageLegs: [...(e?.usageLegs ?? []), cutCallLeg(prep, estimate, { reason, at: cut.at })],
    },
  };
}

/**
 * Records the call a stop cut short when no reply keeps it: no provider reported its usage, so its spend is the
 * engine's estimate, stored as an estimated observation the owner's spend counts as such. Nothing is recorded when the
 * stop landed between calls, or when an observation past the completed calls shows the cut call reported its own.
 * The turn is already ending on another failure, so a failed write is logged beside it, never thrown over it.
 */
async function recordCutCall(
  ctx: EngineContext,
  prep: TurnPrep,
  observations: GenerationObservationSession,
  cut: { readonly stopped: StoppedTurn; readonly reason: TurnAbortReason },
): Promise<void> {
  const { stopped, reason } = cut;
  const { estimate } = stopped;
  try {
    if (estimate === null || (await observations.load()).length > stopped.completedCalls) {
      return;
    }
    const { connection } = prep;
    await observations.onCutCall({
      funderUserId: connection.ownerId,
      connectionId: connection.connectionId,
      leg: cutCallLeg(prep, estimate, { reason, at: ctx.now() }),
    });
  } catch (err) {
    getLog(ctx.logger).warn({ err, chatId: prep.claim.chatId }, "chat: the cut call's estimated spend could not be recorded");
  }
}

/** What a later turn sends back of this one: the replayable reasoning blocks (A1), stored beside `reasoning` (the
 *  rendered text), and the provider-executed tool items. The assembly reads both. */
function replayMaterialOf(e: TurnEconomics | null): Pick<Parameters<typeof appendVariantStatements>[1]["variant"], "reasoningParts" | "providerItems"> {
  return { reasoningParts: e?.reasoningParts ?? null, providerItems: e?.providerItems ?? null };
}

/** Builds the variant payload (content + reasoning + economics + per-swipe snapshot) — every persist mode
 *  writes the same generation record. */
function variantPayloadOf(
  prep: TurnPrep,
  result: Awaited<ReturnType<typeof runTurnPipeline>>,
  genStartedAt: number,
  genFinishedAt: number,
): Parameters<typeof appendVariantStatements>[1]["variant"] {
  const e = result.economics;
  return {
    content: result.content,
    reasoning: result.reasoning,
    // The measured reasoning window (the live producer the three stats readers were missing) and the
    // runtime's per-wire sidecar (§5.3c), in ONE parsed blob.
    metadata: liveVariantMetadata(result),
    ...economicsCommon(e),
    contextWindow: e?.contextWindow ?? null,
    maxOutputTokens: e?.maxOutputTokens ?? null,
    // The APPLIED effort off the runner (compose reads `ChatResult.appliedEffort`), never the requested intent —
    // that folds into `params`. The two economics sidecars every wire normalizes ride beside it.
    reasoningEffort: e?.reasoningEffort ?? null,
    reasoningTokens: e?.reasoningTokens ?? null,
    reasoningTokenProvenance: e?.reasoningTokenProvenance,
    costDetails: e?.costDetails ?? null,
    ...replayMaterialOf(e),
    logprobs: e?.logprobs ?? null,
    // The cue SHAPE sent ahead of this reply, replayed verbatim before it on a prefix-bound carry.
    cue: result.cue,
    contextBoundaryMessageId: result.contextBoundaryMessageId,
    // The pipeline window the engine measured; the reconcile + live stats mirror both read gf-gs for gen-time.
    genStartedAt,
    genFinishedAt,
    ttftMs: e?.ttftMs ?? null,
    finishReason: e?.finishReason ?? null,
    stopReason: e?.stopReason ?? null,
    terminalReason: e?.terminalReason ?? null,
    generationId: e?.generationId ?? null,
    requestIds: e?.requestIds ?? null,
    // The EFFECTIVE settings the request ran under (the preset's params, custom stops joined) — the same
    // value the pipeline handed the wire, recorded as-is.
    params: result.request.intent,
    promptSnapshot: result.request.prompt,
    // The turn's macro op-log is copied (never aliased) since the shared per-round array is cleared after
    // each speaker's commit.
    variableDelta: [...(prep.assembleContext.opLog ?? [])],
    // WAVE MU delivery — the turn's user-macro draw record (frozen ∪ fresh), resolved ONCE at registry build
    // (verbs/turn.ts) and immutable for the round: every speaker's variant persists the same record, and a
    // swipe of any of them replays it. Unlike the op-log there is nothing to splice per speaker.
    macroDraws: prep.userMacroDraws ?? null,
    toolCalls: result.toolRecords.length > 0 ? result.toolRecords : null,
  };
}

/** The economics + gen-window a mirror-builder canon row reads for the freshly-generated variant. Shared by
 *  the append-variant/continue signed-delta rows so they mirror `reconcileStats`'s fold column-for-column. */
function generatedRowEconomics(
  result: Awaited<ReturnType<typeof runTurnPipeline>>,
  genStartedAt: number,
  genFinishedAt: number,
): {
  tokensIn: number | null;
  tokensOut: number | null;
  tokenProvenance: TokenProvenance;
  costUsd: number | null;
  costProvenance: TokenProvenance;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  contextWindow: number | null;
  genStartedAt: number;
  genFinishedAt: number;
  model: string | null;
  provider: string | null;
  metadata: VariantMetadata | null;
} {
  const e = result.economics;
  const tokensIn = e?.tokensIn ?? null;
  const tokensOut = e?.tokensOut ?? null;
  return {
    tokensIn,
    tokensOut,
    // Economics on this path came from the live provider result. A reported zero is still a measured
    // sample; absence on both axes is the only unrecorded state.
    tokenProvenance: e?.tokenProvenance ?? (tokensIn !== null || tokensOut !== null ? "measured" : "unrecorded"),
    costUsd: e?.costUsd ?? null,
    costProvenance: e?.costProvenance ?? "unrecorded",
    cacheReadTokens: e?.cacheReadTokens ?? null,
    cacheWriteTokens: e?.cacheWriteTokens ?? null,
    contextWindow: e?.contextWindow ?? null,
    genStartedAt,
    genFinishedAt,
    model: e?.model ?? null,
    provider: e?.provider ?? null,
    // The SAME blob the variant row persists (§5.3c): the live stats mirror folds `reasoning_duration`
    // exactly as `reconcileStats` re-derives it from the written row, so the two can never disagree.
    metadata: liveVariantMetadata(result),
  };
}

/**
 * The per-turn stats delta(s) the commit applies, matching what `reconcileStats` folds for the same canon
 * change. One builder per persist mode:
 *   • new-slot assistant — {@link assistantTurnDelta}, a fresh assistant slot's fold.
 *   • new-slot user (impersonate) — {@link canonMessageDelta} on a role:"user" row (userTurns + economics,
 *     never an assistant turn/model bucket).
 *   • append-variant (swipe) — the selected-swap: remove the old variant as the selected message (-1), add
 *     it back as a swipe (+1), add the new variant as the selected message (+1).
 *   • continue — (new - old) on the slot.
 */
async function buildTurnStatsDeltas(args: {
  readonly ctx: EngineContext;
  readonly prep: TurnPrep;
  readonly persist: TurnPersist;
  readonly target: SlotTarget | null;
  readonly result: Awaited<ReturnType<typeof runTurnPipeline>>;
  readonly speakerCharacterId: CharacterId | null;
  readonly genStartedAt: number;
  readonly genFinishedAt: number;
  readonly now: number;
}): Promise<RetainedTurnStats> {
  const { ctx, prep, persist, target, result, genStartedAt, genFinishedAt, now } = args;
  const ownerId = prep.runAsUserId;
  const econ = generatedRowEconomics(result, genStartedAt, genFinishedAt);

  if (persist.mode === "new-slot") {
    if (persist.role === "assistant") {
      return {
        deltas: [
          ...assistantTurnDelta({
            ownerId,
            characterId: args.speakerCharacterId,
            economics: {
              content: result.content,
              reasoning: result.reasoning,
              // The SAME sidecar the row persists — the new-slot builder folds `reasoning_duration` out
              // of it exactly as the swipe/continue builders (which read the committed row) already do.
              metadata: econ.metadata,
              ...economicsCommon(result.economics),
              contextWindow: result.economics?.contextWindow ?? null,
              genTimeMs: genFinishedAt - genStartedAt,
            },
            now,
          }),
        ],
        contributions: [],
      };
    }
    // impersonate: the rebuild folds a user row (userTurns + economics, no assistantTurns/character/model grain).
    return {
      deltas: [
        ...canonMessageDelta({
          ownerId,
          sign: 1,
          now,
          row: {
            characterId: null,
            role: persist.role,
            createdAt: now,
            content: result.content,
            reasoning: result.reasoning,
            selectedIdx: null,
            variantCount: 1,
            ...econ,
          },
        }),
      ],
      contributions: [],
    };
  }

  // append-variant/continue mutate an existing slot — load its pre-mutation selected-variant row so the
  // signed deltas subtract exactly what the rebuild folded before the write.
  const contributions = target === null ? null : await readRetainedCanonContributions(ctx.db, prep.claim.chatId, [target.messageId]);
  const slot = contributions?.slots[0];
  if (slot === undefined || contributions === null || target === null) {
    throw new ChatNotFoundError(prep.claim.chatId);
  }
  const variants = contributions.variants.filter((variant) => variant.messageId === slot.id);
  const selected = variants.find((variant) => variant.id === slot.selectedVariantId) ?? null;
  const old = canonRowOf(slot, selected, variants.length);

  if (persist.mode === "append-variant") {
    return {
      deltas: [
        ...canonMessageDelta({ ownerId, sign: -1, now, row: old }),
        ...swipeVariantDelta({
          ownerId,
          sign: 1,
          now,
          row: {
            characterId: old.characterId,
            msgCreatedAt: old.createdAt,
            content: old.content,
            tokensIn: old.tokensIn,
            tokensOut: old.tokensOut,
            tokenProvenance: old.tokenProvenance,
            genStartedAt: old.genStartedAt,
            genFinishedAt: old.genFinishedAt,
            model: old.model,
            provider: old.provider,
            reasoning: old.reasoning,
            metadata: old.metadata,
          },
        }),
        ...canonMessageDelta({
          ownerId,
          sign: 1,
          now,
          row: {
            characterId: target.characterId,
            role: target.role,
            createdAt: old.createdAt,
            content: result.content,
            reasoning: result.reasoning,
            selectedIdx: target.variantCount,
            variantCount: target.variantCount + 1,
            ...econ,
          },
        }),
      ],
      contributions: [contributions],
    };
  }

  // continue: (new - old) on the slot — the extended variant replaces the pre-continue one (same idx/count).
  return {
    deltas: [
      ...canonMessageDelta({
        ownerId,
        sign: 1,
        now,
        row: {
          characterId: old.characterId,
          role: old.role,
          createdAt: old.createdAt,
          // Mirrors the commit's postfix-delimited join so both sides join identically.
          content: old.content + continuePostfixDelimiter(prep) + result.content,
          reasoning: combineReasoning(old.reasoning, result.reasoning),
          selectedIdx: old.selectedIdx,
          variantCount: old.variantCount,
          ...econ,
        },
      }),
      ...canonMessageDelta({ ownerId, sign: -1, now, row: old }),
    ],
    contributions: [contributions],
  };
}

/** Builds one persist-mode's canon statements + the committed-view reader, for a given tail seq. Re-mints
 *  the new-slot ids on every call (the retry needs fresh ids). */
function buildCommitPlan(args: {
  readonly ctx: EngineContext;
  readonly prep: TurnPrep;
  readonly persist: TurnPersist;
  readonly target: SlotTarget | null;
  readonly result: Awaited<ReturnType<typeof runTurnPipeline>>;
  readonly variant: ReturnType<typeof variantPayloadOf>;
  readonly now: number;
  readonly seq: number;
}): {
  statements: BatchStmt[];
  speakerCharacterId: CharacterId | null;
  /** THE SLOT this generation lands in — freshly minted for `new-slot`, the target's for a swipe/continue.
   *  §6.7's `message_assets` links are keyed on it, and on the seq-RETRY path the new-slot id is re-minted,
   *  so the links must be built from THIS value and never from a cached one. */
  messageId: MessageId;
  loadView: () => Promise<MessageView>;
} {
  const { ctx, prep, persist, target, result, variant, now, seq } = args;
  if (persist.mode === "new-slot") {
    const characterId = persist.role === "assistant" ? prep.speakerCharacterId : null;
    const insertParams = {
      messageId: ctx.newMessageId(),
      variantId: ctx.newMessageVariantId(),
      chatId: prep.claim.chatId,
      seq,
      role: persist.role,
      // DECLARED purpose: a narrator round's one synthetic turn is born `kind:'narrator'` (the other narrator
      // writer is `postNarratorMessage`). Everything else is born `standard`. This is what makes narrator-ness
      // survive the two things that used to erase it — deleting the synthetic group character (its attribution
      // FK SET-NULLs) and flipping the room's `output` dial, which retroactively re-classified history. The
      // canon `role` is untouched (`assistant`): the wire mapping is a SHAPE-time dispatch, never storage.
      kind: prep.shape?.output === "narrator" && persist.role === "assistant" ? ("narrator" as const) : DEFAULT_MESSAGE_KIND,
      characterId,
      authorUserId: persist.authorUserId ?? null,
      personaId: persist.personaId ?? null,
      // Turn origin — stamped on the reply slot. Absent on `prep` ⇒ the DB default ('human'/0), so a
      // human/character/agent turn is byte-identical; an automation `requestTurn` threads these through.
      ...(prep.initiator !== undefined ? { initiator: prep.initiator } : {}),
      ...(prep.automationDepth !== undefined ? { automationDepth: prep.automationDepth } : {}),
      now,
      variant,
    };
    const view = buildCommittedMessageView(insertParams);
    return {
      statements: insertCanonMessageStatements(ctx.db, insertParams),
      speakerCharacterId: characterId,
      messageId: insertParams.messageId,
      loadView: (): Promise<MessageView> => Promise.resolve(view),
    };
  }
  if (target === null) {
    throw new ChatNotFoundError(prep.claim.chatId);
  }
  if (persist.mode === "append-variant") {
    return {
      statements: appendVariantStatements(ctx.db, {
        messageId: target.messageId,
        variantId: ctx.newMessageVariantId(),
        idx: target.variantCount,
        now,
        variant,
      }),
      speakerCharacterId: target.characterId,
      messageId: target.messageId,
      loadView: (): Promise<MessageView> => readCommittedView(ctx, target.messageId),
    };
  }
  // continue: extend the selected variant in place; snapshot the pre-continue state so undo/revert round-trip.
  const continuationContent = continuePostfixDelimiter(prep) + result.content;
  const signed = continuedSignatureMetadata({
    beforeContent: target.content,
    additionContent: continuationContent,
    before: target.metadata,
    addition: variant.metadata,
    beforeTools: target.toolCalls,
    additionTools: variant.toolCalls ?? [],
    additionOffset: continuePostfixDelimiter(prep).length,
  });
  const metadata = withContinuedCapFact(target, signed);
  return {
    statements: continueVariantStatements(ctx.db, {
      variantId: target.selectedVariantId,
      variant: {
        ...variant,
        content: target.content + continuationContent,
        metadata,
        reasoning: combineReasoning(target.reasoning, result.reasoning),
        toolCalls: metadata?.continuationTools?.after,
      },
      preContinueContent: target.content,
      preContinueReasoning: target.reasoning,
      lastContinuationContent: continuationContent,
      lastContinuationReasoning: result.reasoning,
    }),
    speakerCharacterId: target.characterId,
    messageId: target.messageId,
    loadView: (): Promise<MessageView> => readCommittedView(ctx, target.messageId),
  };
}

// The continue's sidecar replaces the stopped call's, so a reply continued past its output cap is stamped here, with
// which body ran past it: an undo of this continue clears only what this continue added.
function withContinuedCapFact(target: SlotTarget, metadata: VariantMetadata | null): VariantMetadata | null {
  if (variantRunFactsOf(target.metadata, target.continuationUndone).outputCapReached) {
    return { ...metadata, [VARIANT_METADATA_OUTPUT_CAP_KEY]: OUTPUT_CAP_REACH.carried };
  }
  return target.finishReason === BUDGET_FINISH_REASON ? { ...metadata, [VARIANT_METADATA_OUTPUT_CAP_KEY]: OUTPUT_CAP_REACH.lastContinue } : metadata;
}

/** The warning a committed turn owes for its global plane: a held plane that a macro read or wrote, or staged writes
 *  a cap refused. */
function globalVariablesWarning(globals: TurnGlobalVariables | undefined, dropped: number): PlainChatWarningCode | null {
  if (globals === undefined) {
    return null;
  }
  if (globals.mode === "held") {
    return globals.writes.length > 0 || globals.heldReads.length > 0 ? "global_variables_held" : null;
  }
  return dropped > 0 ? "global_variable_dropped" : null;
}

/** Commits a turn's generation per the persist mode + the stats delta in one atomic batch, then emits
 *  `messageCommitted`. Funding stays frozen; retained accounting follows the canonical cohort. */
async function commitGeneration(args: {
  readonly observations: GenerationObservationSession;
  readonly announcedTurnId: ChatTurnId;
  readonly ctx: EngineContext;
  readonly deps: EngineDeps;
  readonly prep: TurnPrep;
  readonly persist: TurnPersist;
  readonly target: SlotTarget | null;
  readonly result: Awaited<ReturnType<typeof runTurnPipeline>>;
  readonly nextSeq: number;
  readonly genStartedAt: number;
  readonly genFinishedAt: number;
  /** §6.7 — the CAS ids of the pictures this generation emitted and the engine already stored, in the order
   *  their spans were spliced into `result.content`. Each gets a `message_assets` link stamped
   *  `inline-reply`, in THIS batch: a body `asset:` span retains its blob only for an owner seated in the
   *  room (`asset-refs.ts`), so the link is the reference that holds for every viewer and the room render
   *  grant reads. It is also what the wire-history fence reads to let the model see its own picture next
   *  turn — one row, two jobs, both load-bearing. */
  readonly inlineReplyAssetIds: readonly AssetId[];
  /** Set when the caller's Stop or a shutdown ended this turn after text streamed, and the reply is kept. */
  readonly kept?: KeptReply | undefined;
  /** Called once the reply's batch has landed, before anything after it that can still throw. */
  readonly onCommitted?: (() => void) | undefined;
}): Promise<MessageView> {
  const { ctx, deps, prep, persist, target, nextSeq, genStartedAt, genFinishedAt, kept } = args;
  const facts = await args.observations.load();
  const observed = observedResult(
    args.result,
    facts.map((fact) => fact.leg),
  );
  // An observation past the completed calls is the cut call's own measured usage; only without one is it estimated.
  const result =
    kept?.kind === "cut"
      ? stoppedResult(
          observed,
          prep,
          {
            estimate: facts.length > kept.stopped.completedCalls ? null : kept.stopped.estimate,
            completedCalls: kept.stopped.completedCalls,
            at: ctx.now(),
          },
          kept.reason,
        )
      : observed;
  const now = ctx.now();
  const variant = variantPayloadOf(prep, result, genStartedAt, genFinishedAt);
  const globals = prep.assembleContext.globalVariables;
  let droppedGlobalWrites = 0;

  const attempt = async (seq: number): Promise<MessageView> => {
    const { statements, speakerCharacterId, messageId, loadView } = buildCommitPlan({
      ctx,
      prep,
      persist,
      target,
      result,
      variant,
      now,
      seq,
    });
    // The retaining links ride the SAME atomic batch as the slot/variant, keyed on THIS attempt's slot id so
    // a seq-retry re-links against the re-minted row. A swipe links onto the SLOT (the table's grain), so a
    // swiped-away variant's blob is retained with no rendered reference — wasteful and correct; §6.7 rules a
    // variant-scoped GC pass a later fork.
    statements.push(
      ...insertMessageAssetStatements(ctx.db, {
        rows: args.inlineReplyAssetIds.map((assetId) => ({ id: ctx.newMessageAssetId(), messageId, assetId })),
        origin: INLINE_REPLY_ORIGIN,
        now,
      }),
    );

    const stats = await buildTurnStatsDeltas({
      ctx,
      prep,
      persist,
      target,
      result,
      speakerCharacterId,
      genStartedAt,
      genFinishedAt,
      now,
    });
    const retainedStats = await prepareRetainedCanonStats(ctx, prep.claim.chatId, stats.deltas, {
      sources: target === null ? [] : [{ ...target, id: target.messageId, chatId: prep.claim.chatId }],
      contributions: stats.contributions,
    });
    statements.unshift(...args.observations.transferStatements(facts, retainedStats.predicate));
    appendStatsDeltas(ctx, statements, retainedStats.deltas);

    // Recomputes chats.runtime_variables reflecting this commit's delta, in the same atomic batch: new-slot
    // appends at the tail seq; append-variant/continue override the target slot's delta.
    const turnDelta = variant.variableDelta ?? [];
    const currentDeltas = await loadVariableDeltas(ctx.db, prep.claim.chatId);
    const postEntries =
      persist.mode === "new-slot" || target === null
        ? [...currentDeltas, { seq, delta: turnDelta }]
        : currentDeltas.map((e) => (e.messageId === target.messageId ? { seq: e.seq, delta: turnDelta } : e));
    statements.push(runtimeVariablesUpdateStatement(ctx.db, prep.claim.chatId, foldChain(postEntries)));
    // The turn's `{{setglobalvar}}` writes commit with the reply (D337), so a failed or aborted turn stores none.
    // A swipe re-renders and re-commits its writes: an upsert of the same key, never a second row.
    if (globals?.mode === "staged" && globals.writes.length > 0) {
      const planned = await ctx.globalVariableWriteStatements(prep.runAsUserId, globals.writes);
      statements.push(...planned.statements.map(statementForOwner));
      droppedGlobalWrites = planned.droppedCount;
    }

    // THE WRITE FENCE — the LAST thing before the batch, and re-run on the seq-retry. Everything
    // above is in-memory statement building; this is where the turn stops being reversible.
    await assertTurnMayCommit(ctx, deps, prep, kept !== undefined);
    await args.observations.commit(prep.claim, statements, facts, retainedStats.predicate);
    args.onCommitted?.();
    return loadView();
  };

  // A lock-free generate runs concurrent with a locked send, and both allocate maxSeq+1 before the
  // pipeline, so the slower committer's new-slot insert can lose the seq-unique race after the generation
  // was already paid + streamed. Retry once with a re-derived head (the generation is in hand, no re-pay).
  const view = await attempt(nextSeq).catch(async (err: unknown) => {
    if (persist.mode === "new-slot" && isConstraintViolation(err)?.kind === "unique") {
      return attempt((await loadMaxMessageSeq(ctx.db, prep.claim.chatId)) + 1);
    }
    throw err;
  });
  // A group round reuses ONE assembleContext across its speakers, so the by-reference op-log accumulates;
  // clear it now that this turn's ops are COMMITTED, so the next speaker's delta starts empty.
  //
  // AFTER THE WRITE, NEVER BEFORE. Clearing it up front — while `variant` already held the
  // spread-copy — mutated a context the CALLER owns before anything durable existed: any throw out of
  // `attempt` (the fence above, a DB fault, a stats read) left the round's shared log emptied with nothing
  // committed, and a retry on that same context wrote an empty `variableDelta`. The snapshot is taken at
  // `variantPayloadOf`; only the producer-state reset belongs here, and only on success.
  prep.assembleContext.opLog?.splice(0);
  const globalWarning = globalVariablesWarning(globals, droppedGlobalWrites);
  globals?.writes.splice(0);
  globals?.heldReads.splice(0);
  await deps.emit({ type: "messageCommitted", chatId: prep.claim.chatId, messageId: view.id, view, turnId: args.announcedTurnId });
  if (globalWarning !== null) {
    await deps.emit({ type: "warning", chatId: prep.claim.chatId, code: globalWarning });
  }
  // Decided here, not in the stream scrub: a turn commits one body, and it is the transformed text members actually read.
  // A scrub sees every delta, sees bytes a receive transform may still rewrite, and sees turns that never commit.
  // A kept stopped reply ends where the Stop cut it, so a tag left open there is the cut, not a lost tail.
  const cutOff = kept?.kind === "cut" || (view.finishReason !== null && CUT_OFF_FINISH_REASONS.has(view.finishReason));
  if (concealsBrokenHiddenTag(view.content, cutOff)) {
    await deps.emit({ type: "warning", chatId: prep.claim.chatId, code: HIDDEN_TAG_BROKEN_CODE });
  }
  return view;
}

/**
 * THE PRE-WRITE FENCE: may this turn still commit canon?
 *
 * Cancellation is not a write barrier. The heartbeat ({@link runInLockWithHeartbeat}) aborts the turn's
 * composed signal the moment it finds the lock stolen or gone, but the ONLY thing that honors an abort
 * mid-turn is the provider stream — a generation that had already finished streaming was past its last
 * cancellation point and went on to write, under a lock a different holder now owned. Both halves are
 * checked here, immediately before the batch:
 *
 *  • the SIGNAL — covers the caller's Stop and the heartbeat's stale-lock abort. `throwIfAborted` carries
 *    the signal's own reason, so `abortReasonFor` still classifies it "user" vs "stale" downstream. A kept
 *    stopped reply skips this half: the caller's Stop is the reason it commits. Its lock-holder half still
 *    runs, so a lock lost during the Stop refuses the write exactly as it would any other.
 *  • the LOCK HOLDER — the fact the abort is a proxy for. A `lockFree` turn has no lock to hold (it runs
 *    concurrent with a locked send BY DESIGN — its seq-unique retry is what makes that safe), so it is
 *    fenced by the signal alone.
 *
 * NOT A TRANSACTION-LEVEL FENCE, deliberately. `db.transaction()` is banned in product code and
 * `@orb/db/query::batchMany`'s header bans batching a SELECT ahead of writes (a read's rows cannot gate
 * the writes built beside it), so the ownership predicate cannot ride inside the commit batch. What
 * remains is the batch's own latency instead of a whole generation's — and {@link runInLockWithHeartbeat} no longer releases the lock while this body is still
 * live, so the same-process half of the race is closed outright.
 */
async function assertTurnMayCommit(ctx: EngineContext, deps: EngineDeps, prep: TurnPrep, keepsStoppedReply: boolean): Promise<void> {
  if (!keepsStoppedReply) {
    prep.signal.throwIfAborted();
  }
  if (prep.lockFree === true) {
    return;
  }
  if (await holdsLock(ctx.db, prep.claim.chatId, deps.holder)) {
    return;
  }
  getLog(ctx.logger).error(
    { chatId: prep.claim.chatId, holder: deps.holder },
    "chat: turn-lock NOT held at the commit fence — refusing the canon write (stolen or gone mid-turn)",
  );
  throw new ChatOperationError(CHAT_OP_CODES.aborted, "turn-lock lost before the canon write (stolen or gone)");
}

/** Project the turn's loaded canon (`canonAll`) PLUS the just-committed reply (`view`) into the name-stamped,
 *  token-measured transcript the rpg state round reasons from (crunchy-cluster redesign §1.3). `canonAll` was
 *  loaded pre-turn so it does NOT carry this reply; append `view` (the latest beat) and drop any stale row with
 *  the same id (a regenerate replaces the slot). Oldest→newest, hidden spans INTACT (model-plane, D110 §3.6);
 *  system rows kept (the consumer decides — the knob is rpg's). Zero extra reads — the canon is already in
 *  scope (§1.4). Rides the SHARED substrate projection (`projectRpgTranscript`) so this in-turn feed and the
 *  `resolveCanonWindow` resync deep-read can never drift. */
function projectTurnRpgTranscript(canonAll: readonly MessageView[], view: MessageView, names: HistoryMacroNames): RpgTurnTranscriptMessage[] {
  const rows = [...canonAll.filter((m) => m.id !== view.id), view];
  return projectRpgTranscript(rows, names);
}

/** The post-turn rpg round's own trace root — one name so the debug surface and any future filter agree. */
const RPG_ROUND_SPAN = "rpg.turnCompleted";

/** The trace-ring request id that round is bucketed under. Its OWN id, never the HTTP request's: the round
 *  outlives the request, and a span arriving after that root sealed is dropped as a late orphan. */
function rpgRoundRequestId(turnId: ChatTurnId): string {
  return `rpg-turn:${turnId}`;
}

/** The post-turn memory-build pass's own trace root (I-7: it ran under NO live span — same outlives-the-request
 *  class as the rpg round). Covers the whole build: segments, the group-as-character digest, and every seated
 *  character's scoped digest — one trace shows the round's full cost, not just its first hop. */
const MEMORY_SPAN = "memory.turnCompleted";

/** The trace-ring request id the memory build is bucketed under — its OWN id, for the same reason
 *  `rpgRoundRequestId` gives one to the rpg round. */
function memoryRequestId(turnId: ChatTurnId): string {
  return `memory-turn:${turnId}`;
}

// The existing terminal boundaries own failures; graph lifetime owns joining their settlement.
function trackSettledWork(ctx: EngineContext, chatId: ChatId, work: Promise<void>): void {
  ctx.trackBackground(work, chatId);
}

/** THIS turn's already-composed prose view (PROSE-1 S4) — captured, never re-resolved (see
 *  `RpgTurnContext.prose`). The SAME record the assembler read for the prompt the post-commit state round is
 *  about to extract from, and the same one the gather handed the fold mount, so the narrator and the
 *  extractor are taught one vocabulary. Absent (a hand-built context) ⇒ `{}` ⇒ the shipped defaults.
 *
 *  Its own function purely so the `??` stays out of the turn body's cognitive-complexity budget, which is at
 *  its ceiling — the alternative was raising the ceiling for one coalesce. */
function turnProse(prep: TurnPrep): ProseOverrides {
  return prep.assembleContext.prose ?? {};
}

/** Fire-and-forget the rpg post-turn FLUSH (D58): after the variant commits, flush the turn's
 *  staged tool writes onto the committed variant, keyed by `turnId`. Null op = rpg not wired (byte-identical
 *  no-op). Fire-and-forget with `.catch` — a background staging flush must NEVER turn a committed reply into an
 *  abort; the reply already landed. Inert until the rpg tool registrants stage anything.
 *
 *  IT GETS ITS OWN TRACE (the round was invisible to observability): this is the most expensive thing the
 *  turn does after the reply lands — a whole state round with its own provider call and its own writes — and
 *  it ran under NO live span. Not because nothing is active at the dispatch instant (the `trpc.*` span is),
 *  but because the round OUTLIVES the request: by the time its work runs the request root has sealed, and the
 *  ring DROPS every span arriving for a sealed bucket. So it opens a DETACHED root of its own
 *  (`withRequestSpan`, whose `root: true` is what makes that detach real), keyed by the turn —
 *  `/api/_debug/traces` shows the round as its own trace with its provider + db children under it, instead of
 *  nothing. The span marks itself error on the same throw the warn below records. */
function fireRpgTurnCompleted(
  ctx: EngineContext,
  committed: { readonly claim: RoomClaim; readonly view: MessageView; readonly turnId: ChatTurnId },
  turn: RpgTurnContext,
): void {
  const { claim, view, turnId } = committed;
  if (ctx.rpg !== null) {
    const rpg = ctx.rpg;
    // Fire-and-forget still (a background flush must NEVER turn a committed reply into an abort), but LOG the
    // failure — a silent `.catch(() => undefined)` made a broken rpg flush/extraction invisible in prod (the
    // diagnosis that surfaced the routing bug). The reply already landed; this only records that the state
    // write behind it failed. `turn` carries THIS turn's ALREADY-RESOLVED connection + enforced owner-consent
    // verdict so the rpg state round runs on the exact same route/consent the engine gated — never a second
    // hand-rolled resolve/consent path.
    trackSettledWork(
      ctx,
      view.chatId,
      withRequestSpan({ traces: ctx.traces, requestId: rpgRoundRequestId(turnId) }, RPG_ROUND_SPAN, { chatId: view.chatId, messageId: view.id, turnId }, () =>
        rpg.onTurnCompleted({ claim, messageId: view.id, variantId: view.selectedVariantId, turnId, turn }),
      ).catch((err: unknown) => getLog(ctx.logger).warn({ err, chatId: view.chatId, turnId }, "rpg: post-turn flush failed (reply already committed)")),
    );
  }
}

/** The rpg turn-abort clear's own trace root (I-7: same outlives-the-request class as `fireRpgTurnCompleted`
 *  above — the abort path returns to the caller before this staging clear finishes). */
const RPG_ABORT_SPAN = "rpg.turnAborted";

/** A DISTINCT prefix from `rpgRoundRequestId` (never the same bucket as a completed round — the two are
 *  mutually exclusive per turn, but a shared key would blur "completed" and "aborted" traces together). */
function rpgAbortRequestId(turnId: ChatTurnId): string {
  return `rpg-turn-abort:${turnId}`;
}

/** Fire-and-forget the rpg turn-abort CLEAR (D58 hardening a): drop the turn's staged tool
 *  writes so a dead turn never flushes into the next turn on this chat. Null op = rpg not wired. Fire-and-
 *  forget — clearing staging must never mask the abort the caller is already surfacing. Wrapped in its own
 *  DETACHED root for the same reason `fireRpgTurnCompleted` is: it outlives the request.
 *
 *  The catch LOGS (it was `.catch(() => undefined)`). This is the hook whose silence costs the most:
 *  a failed clear leaves the dead turn's staged writes in place, so the NEXT turn on this chat flushes them
 *  — the exact cross-turn contamination the clear exists to prevent, previously invisible. Warn + ids (the
 *  sibling convention); the detached root records the rejection before this outer catch logs it. */
function fireRpgTurnAborted(ctx: EngineContext, chatId: ChatId, turnId: ChatTurnId, reason: TurnAbortReason): void {
  if (ctx.rpg !== null) {
    const rpg = ctx.rpg;
    trackSettledWork(
      ctx,
      chatId,
      withRequestSpan({ traces: ctx.traces, requestId: rpgAbortRequestId(turnId) }, RPG_ABORT_SPAN, { chatId, turnId, reason }, () =>
        rpg.onTurnAborted(chatId, turnId, reason),
      ).catch((err: unknown) => getLog(ctx.logger).warn({ err, chatId, turnId, reason }, "rpg: turn-abort staging clear failed (the turn is still aborted)")),
    );
  }
}

/** The compaction config + context cap this turn runs under — the PRESET params (`promptConfig.params`), the one
 *  home a managed mode, a cap and a context ceiling are set. */
function resolveEffectiveCompaction(prep: TurnPrep): {
  readonly compaction: NonNullable<UserIntent["compaction"]>;
  readonly maxContextTokens: number | undefined;
  readonly maxOutputTokens: number | undefined;
} {
  const presetParams = prep.assembleContext.promptConfig.params;
  // OWNER RULING: compaction is a SAFETY property (no chat may error from context growth) — turning it OFF is not
  // an option. Absent on BOTH ⇒ the RESOLVED default `DEFAULT_COMPACTION_MODE` (managed) + the default pct, so an
  // unconfigured agent-sdk chat gets OUR durable marker, never nothing. `auto` can't be the safe floor while its
  // functioning on non-Anthropic backends is unverified (probe-1 gap). ONE home for the default; the UI reads it too.
  const configured = presetParams.compaction;
  return {
    compaction: configured ?? { mode: DEFAULT_COMPACTION_MODE, thresholdPct: MANAGED_COMPACT_DEFAULT_PCT },
    maxContextTokens: presetParams.maxContextTokens,
    maxOutputTokens: presetParams.maxOutputTokens,
  };
}

/** The managed-compaction trigger decision: `true` when this turn's CUMULATIVE context usage crossed the managed
 *  pct OR the fit dropped rows (the reactive arm).
 *
 *  PROACTIVE (pct) SIGNAL — the FIT ESTIMATE is authoritative (`fitUsedTokens`/`fitCeilingTokens`), because it is
 *  cumulative over the FULL canon on EVERY api. Provider `tokensIn` is NOT a reliable cumulative signal on the
 *  agent-sdk stateful path: a RESUMING SDK session reports only the per-turn DELTA (hosted-verified: tokensIn
 *  ≈ 2 after the first turn), so `tokensIn/window` never crosses the pct there. Provider usage is used ONLY as a
 *  corroborating BUMP — if the backend reports a bigger cumulative usage than we estimated (a full-prompt stateless
 *  send), that wins. So the pct arm bites correctly on both paths; the reactive fit-drop arm is the backstop the
 *  hosted stateful path relies on (its fit ceiling still trims the full canon). */
function compactionTriggered(compaction: NonNullable<UserIntent["compaction"]>, result: Awaited<ReturnType<typeof runTurnPipeline>>): boolean {
  const pct = compaction.thresholdPct ?? MANAGED_COMPACT_DEFAULT_PCT;
  const ceiling = result.fitCeilingTokens;
  const e = result.economics;
  const providerUsed = (e?.tokensIn ?? 0) + (e?.tokensOut ?? 0);
  // The cumulative usage = the greater of our fit estimate and the provider's report (the provider only wins on a
  // stateless full-prompt send; on a resuming SDK session its delta is smaller and the fit estimate governs).
  const cumulativeUsed = Math.max(result.fitUsedTokens, providerUsed);
  const overThreshold = ceiling !== null && ceiling > 0 && cumulativeUsed >= pct * ceiling;
  return overThreshold || result.droppedCount > 0;
}

/** The managed-compaction coverage point (the seq through which the new marker covers). TWO derivations:
 *   • a real FIT boundary exists (the stateless-style trim path, or a future agent-sdk that surfaces one) → the
 *     seq just before the earliest-KEPT row (everything above the boundary);
 *   • no fit boundary (the agent-sdk norm — the SDK owns context, nothing trims) → keep the newest
 *     `MANAGED_VERBATIM_TAIL` rows verbatim and cover everything older (`maxSeq - tail`).
 *  `undefined` when there is nothing old enough to compact (a short chat under the tail) — no coverage this turn. */
function resolveCoveragePoint(
  result: Awaited<ReturnType<typeof runTurnPipeline>>,
  canonAll: readonly MessageView[],
  compaction: NonNullable<UserIntent["compaction"]>,
): number | undefined {
  if (result.contextBoundaryMessageId !== null) {
    const boundarySeq = canonAll.find((m) => m.id === result.contextBoundaryMessageId)?.seq;
    return boundarySeq === undefined ? undefined : boundarySeq - 1;
  }
  const maxSeq = canonAll.at(-1)?.seq ?? 0;
  const coverage = maxSeq - (compaction.verbatimTail ?? MANAGED_VERBATIM_TAIL);
  return coversCanon(coverage, canonAll) ? coverage : undefined;
}

// A coverage point below the oldest canon row covers nothing. Point 0 is a real row in a room numbered from seq 0.
function coversCanon(coverage: number, canonAll: readonly MessageView[]): boolean {
  const oldest = canonAll.at(0);
  return oldest !== undefined && isCoveredByCompaction(oldest.seq, coverage);
}

/** The context the next dispatch would carry, priced as the turn's fit prices it, against the fit's ceiling — what
 *  the pre-turn compaction trigger reads. `used` = the prompt-eligible rows above the current coverage plus the
 *  output reserve plus the system prompt. This turn's prompt is not assembled yet, so the system prompt is priced at
 *  what the newest reply's turn recorded (0 before any turn recorded one). `null` ⇒ no window or soft cap bounds the
 *  context. */
function preTurnFitUsage(args: {
  readonly assembly: ChatAssemblyOps;
  readonly connection: Resolved<"chat">;
  readonly maxContextTokens: number | undefined;
  readonly maxOutputTokens: number | undefined;
  readonly canonAll: readonly MessageView[];
  readonly currentCoverage: number | null;
  readonly systemTokens: number;
}): { readonly used: number; readonly ceiling: number } | null {
  // The window the turn will send: a guessed one yields to the preset's own Max context tokens, as the fit's does.
  const read = windowForPreset(generationReadOf(args.connection), args.maxContextTokens);
  const budget = args.assembly.buildHistoryBudget({
    windowTokens: read.generation.context.window,
    maxInputTokens: maxInputTokensOf(read.generation),
    maxContextTokens: args.maxContextTokens,
    maxOutputTokens: args.maxOutputTokens,
    systemTokens: args.systemTokens,
    outputCeiling: outputCeilingOf(read),
  });
  const ceiling = args.assembly.fitCeiling(budget);
  if (ceiling === null) {
    return null;
  }
  const eligible = args.canonAll.filter((m) => !m.excludedFromPrompt && m.role !== "system" && !isCoveredByCompaction(m.seq, args.currentCoverage));
  return { used: eligible.reduce((sum, m) => sum + args.assembly.historyTurnTokens(m), 0) + args.systemTokens + budget.reserveOutputTokens, ceiling };
}

/** The PRE-TURN managed-compaction decision (the wedge-state fix): estimate the CUMULATIVE prompt-eligible token
 *  cost the NEXT dispatch would carry (above the current coverage point), and if it is already ≥ the managed pct
 *  of the effective ceiling, return the coverage point to compact THROUGH before dispatch. This closes the
 *  wedge where a chat's context already makes the model FAIL (a resumed session overflowing the window): the
 *  post-turn arm never runs on a failing turn, so without this a doomed chat can never compact its way out.
 *  `undefined` ⇒ under threshold / nothing old enough → no pre-turn compaction. */
function preTurnCoveragePoint(args: {
  readonly assembly: ChatAssemblyOps;
  readonly compaction: NonNullable<UserIntent["compaction"]>;
  readonly connection: Resolved<"chat">;
  readonly maxContextTokens: number | undefined;
  readonly maxOutputTokens: number | undefined;
  readonly canonAll: readonly MessageView[];
  readonly currentCoverage: number | null;
  readonly systemTokens: number;
}): number | undefined {
  const pct = args.compaction.thresholdPct ?? MANAGED_COMPACT_DEFAULT_PCT;
  const usage = preTurnFitUsage(args);
  if (usage === null) {
    return; // no trustworthy ceiling → the pre-check can't threshold (the reactive arm still fires).
  }
  if (usage.used < pct * usage.ceiling) {
    return;
  }
  // Over threshold → compact through everything older than the recent verbatim tail (same rule as the post-turn
  // no-fit-boundary path). Undefined when there is nothing old enough to compact yet.
  const maxSeq = args.canonAll.at(-1)?.seq ?? 0;
  const coverage = maxSeq - (args.compaction.verbatimTail ?? MANAGED_VERBATIM_TAIL);
  return !isCoveredByCompaction(coverage, args.currentCoverage) && coversCanon(coverage, args.canonAll) ? coverage : undefined;
}

/** Emit a background warning or update and discard the bus's result. `deps.emit` is total (FLAG[emit-is-total],
 *  bus.ts): it classifies and reports a dropped append itself and never rejects, so a hook needs no catch. */
async function emitBackground(deps: EngineDeps, event: DurableChatBusEvent): Promise<void> {
  await deps.emit(event);
}

/** The fresh marker + coverage stamp a pre-turn compaction produced, overlaid onto THIS turn's assemble ctx so
 *  its assembly already excludes the covered rows. `null` ⇒ no pre-turn compaction ran (ctx unchanged). */
interface CompactionOverlay {
  readonly compactSummary: string;
  readonly compactedThroughSeq: number;
}

/** Overlay a pre-turn compaction's fresh marker/coverage onto the assemble ctx (a fresh shape, never a mutation —
 *  the speaker-card precedent). Null overlay ⇒ the ctx is returned unchanged (byte-identical no-compaction turn). */
function applyCompactionOverlay(ctx: AssembleContext, overlay: CompactionOverlay | null): AssembleContext {
  if (overlay === null) {
    return ctx;
  }
  return { ...ctx, compactSummary: overlay.compactSummary, compactedThroughSeq: overlay.compactedThroughSeq };
}

/** The pre-turn arm's ELIGIBILITY read, lifted out of the orchestration below so its failure arm can stay
 *  inline, where a reader sees who owns the throw. The compaction config is the preset's
 *  params. A `coveragePoint` of `undefined`
 *  is "not eligible this turn": not managed, not the agent-sdk api, or nothing above the verbatim tail. */
async function preTurnCompactionPlan(
  ctx: EngineContext,
  assembly: ChatAssemblyOps,
  prep: TurnPrep,
  canonAll: readonly MessageView[],
): Promise<{ readonly coveragePoint: number | undefined; readonly instructions: string }> {
  const { compaction, maxContextTokens, maxOutputTokens } = resolveEffectiveCompaction(prep);
  const chat = await loadChatRow(ctx.db, prep.claim.chatId);
  const currentCoverage = chat?.compactedAtSeq ?? null;
  const coveragePoint =
    compaction.mode === "managed" && supportsManagedCompaction(prep.connection)
      ? preTurnCoveragePoint({
          assembly,
          compaction,
          connection: prep.connection,
          maxContextTokens,
          maxOutputTokens,
          canonAll,
          currentCoverage,
          systemTokens: await loadRecordedSystemTokens(ctx.db, prep.claim.chatId),
        })
      : undefined;
  return { coveragePoint, instructions: compaction.instructions ?? DEFAULT_COMPACT_INSTRUCTIONS };
}

/** The PRE-TURN managed-compaction orchestration (the wedge-state fix): load canon, and when the cumulative
 *  estimate already crosses the managed pct, compact BEFORE dispatch so a chat whose context already overflows
 *  the window can escape (the post-turn arm never runs on a failing turn). Awaited, single-flight, failure-honest
 *  (a failed pre-turn compaction logs + proceeds with the pre-compaction canon — never blocks the turn) but
 *  CANCELLABLE: the turn's signal rides into the generation, and a cancelled one propagates instead of
 *  being absorbed as a failure. Returns the (possibly reloaded) canon + maxSeq + a marker overlay (null when
 *  nothing compacted). */
async function runPreTurnCompaction(ctx: EngineContext, deps: OwnedEngineDeps, prep: TurnPrep): Promise<PreTurnCompaction> {
  const { compactionInFlight } = deps;
  const canonAll = await loadCanonHistory(ctx.db, prep.claim.chatId);
  const { coveragePoint, instructions } = await preTurnCompactionPlan(ctx, deps.assembly, prep, canonAll);
  // No pre-turn compaction: return the loaded canon untouched (still avoids a second DB read for maxSeq).
  if (coveragePoint === undefined || compactionInFlight.has(prep.claim.chatId)) {
    return { canonAll, maxSeq: canonAll.at(-1)?.seq ?? 0, compactionOverlay: null, markerFailed: false };
  }
  const { chatId } = prep.claim;
  compactionInFlight.add(chatId);
  let overlay: CompactionOverlay | null = null;
  try {
    const res = await deps.runCompaction({
      chatId,
      connection: prep.connection,
      ownerId: prep.runAsUserId,
      coveragePoint,
      instructions,
      // CANCELLABLE. This arm is AWAITED before dispatch, so it is on the caller's Stop path: without
      // the signal the turn kept paying for — and blocking on — a whole summary generation nobody was waiting
      // for, and only noticed the cancellation afterwards. The post-turn hook is deliberately NOT threaded
      // (it is fire-and-forget under its own detached span, outliving the request by design).
      signal: prep.signal,
    });
    if (res.updated) {
      overlay = { compactSummary: res.summary, compactedThroughSeq: res.compactedAtSeq };
    }
  } catch (compactErr) {
    // A CANCELLED compaction is not a FAILED one. The failure-honest arm below exists so a BROKEN
    // summarizer cannot wedge a turn that could still succeed; a cancelled turn has no such turn to protect,
    // and absorbing its abort here would log a summariser fault that never happened, strike out the user's
    // credential for it, and then dispatch the very generation the caller just cancelled. Re-thrown so
    // `executeTurn`'s catch classifies it exactly like a cancelled generation (user/stale → `abortedOutcome`,
    // no dispatch). The classification is `abortReasonFor`'s — one home, so this seam can never disagree with
    // the turn's own about what a cancellation is.
    if (abortReasonFor(compactErr, prep.signal) !== "error") {
      throw compactErr;
    }
    // FAILURE-HONEST: a failed pre-turn compaction NEVER blocks the turn — log + proceed with the current canon.
    getLog(ctx.logger).warn({ err: compactErr, chatId }, "chat: pre-turn managed compaction failed (proceeding)");
  } finally {
    compactionInFlight.delete(chatId);
  }
  if (overlay !== null) {
    const reloaded = await loadCanonHistory(ctx.db, chatId);
    await emitBackground(deps, { type: "chatUpdated", chatId, automationDepth: turnCascadeDepth(prep) });
    return { canonAll: reloaded, maxSeq: reloaded.at(-1)?.seq ?? 0, compactionOverlay: overlay, markerFailed: false };
  }
  // The marker failed: the turn proceeds on the current canon, and `emitTrimmedNoSummary` raises the no-wall
  // warning once the turn's own fit shows it dropped rows.
  return { canonAll, maxSeq: canonAll.at(-1)?.seq ?? 0, compactionOverlay: null, markerFailed: true };
}

/** What the pre-turn compaction arm hands the turn: the canon to assemble from, a fresh marker overlay (null when
 *  none ran), and whether it wanted a marker that never materialized. */
interface PreTurnCompaction {
  readonly canonAll: readonly MessageView[];
  readonly maxSeq: number;
  readonly compactionOverlay: CompactionOverlay | null;
  readonly markerFailed: boolean;
}

/** THE NO-WALL BELT (owner ruling — compaction is a safety property): the pre-turn arm wanted a marker and none
 *  materialized, so the turn ran on the full canon and the fit-pass's drop-oldest trim is what kept it alive.
 *  Degraded-and-loud: the warning reads the turn's REAL drop count, the one source that knows the fit trimmed. */
async function emitTrimmedNoSummary(deps: EngineDeps, chatId: ChatId, pre: PreTurnCompaction, result: { readonly droppedCount: number }): Promise<void> {
  if (pre.markerFailed && result.droppedCount > 0) {
    await emitBackground(deps, { type: "warning", chatId, code: "context_trimmed_no_summary" });
  }
}

/** The managed-compaction marker build's own trace root (the same
 *  outlives-the-request class and fire-and-forget shape as the other spans in this file). */
const COMPACTION_SPAN = "chat.managedCompaction";

/** The trace-ring request id the compaction build is bucketed under — its OWN id, for the same reason
 *  `rpgRoundRequestId` gives one to the rpg round. Keyed by the TRIGGERING turn (not just `chatId`): the
 *  single-flight Set below is chat-scoped, but the trace should still tie back to which turn fired it. */
function compactionRequestId(turnId: ChatTurnId): string {
  return `compaction-turn:${turnId}`;
}

/** Fire-and-forget the MANAGED-COMPACTION post-turn refresh — the LINEAR memory tier (a running `compactSummary`
 *  marker that stands in for compacted-away history), the sibling of the retrieval-tier digest build and keyed
 *  off the SAME fit boundary.
 *
 *  ROUTE GATED (owner ruling): compaction GENERATION fires only where inference's `supportsManagedCompaction` says the
 *  connection's route compacts — the chat never names a backend, source or api for it. It rebuilds the marker via the chat's
 *  OWN model through the injected `runCompaction` → `quietGenerate`. Stateless apis (chat-completions/
 *  anthropic-messages) NEVER generate a marker — the history-budget fit hard-cap is their only trim. The STORED marker is durable chat
 *  state that CARRIES FORWARD on an api swap (the read side is api-moded but source-agnostic; only WRITE is gated).
 *
 *  TRIGGER (either): (1) total context usage ≥ the managed pct of the effective ceiling (PROVIDER-truth usage
 *  preferred, fit estimate fallback) — PROACTIVE; or (2) this turn's fit dropped rows — REACTIVE. The COVERAGE
 *  POINT is the seq just before the earliest-KEPT message (everything above the boundary). A null boundary leaves
 *  no coverage point → no compaction.
 *
 *  SINGLE-FLIGHT + IDEMPOTENT: at most one in-flight compaction per chat; an unchanged coverage point never
 *  re-fires (map guard + the core's `compactedAtSeq` no-op). FAILURE-HONEST: an empty/thrown marker generation
 *  leaves the EXISTING marker untouched and emits a `compaction_failed` warning (never a half-written marker).
 *  Instructions are preset-overridable (`compaction.instructions`), falling back to `DEFAULT_COMPACT_INSTRUCTIONS`.
 *  Fire-and-forget — a background marker build must NEVER fault the committed reply. */
function fireManagedCompaction(
  ctx: EngineContext,
  deps: OwnedEngineDeps,
  prep: TurnPrep,
  turn: { readonly turnId: ChatTurnId; readonly result: Awaited<ReturnType<typeof runTurnPipeline>>; readonly canonAll: readonly MessageView[] },
): void {
  const { compactionInFlight } = deps;
  const { turnId } = turn;
  // The compaction config is the preset's params.
  const { compaction } = resolveEffectiveCompaction(prep);
  // WRITE is agent-sdk-API-only (the runner axis) — a stateless api never generates a marker.
  if (compaction.mode !== "managed" || !supportsManagedCompaction(prep.connection) || !compactionTriggered(compaction, turn.result)) {
    return;
  }
  const coveragePoint = resolveCoveragePoint(turn.result, turn.canonAll, compaction);
  if (coveragePoint === undefined) {
    return;
  }
  const { chatId } = prep.claim;
  // SINGLE-FLIGHT: one marker build per chat at a time. The unchanged-coverage-point skip is DURABLE (the core's
  // `compactedAtSeq` no-ops an already-covered point → `updated:false`, no generation), so no per-chat map leaks.
  if (compactionInFlight.has(chatId)) {
    return;
  }
  compactionInFlight.add(chatId);
  const instructions = compaction.instructions ?? DEFAULT_COMPACT_INSTRUCTIONS;
  const connection = prep.connection;
  const ownerId = prep.runAsUserId;
  trackSettledWork(
    ctx,
    chatId,
    withRequestSpan({ traces: ctx.traces, requestId: compactionRequestId(turnId) }, COMPACTION_SPAN, { chatId, turnId, coveragePoint }, async () => {
      try {
        const res = await deps.runCompaction({ chatId, connection, ownerId, coveragePoint, instructions, signal: ctx.backgroundSignal });
        // `updated:false` is a benign no-op (already covered / all-hidden span) — nothing changed, nothing to
        // surface. An EMPTY generation over a real span THROWS (handled below), never a silent `updated:false`.
        if (res.updated) {
          // The divider re-reads previewContextFit and picks up the memory fact.
          await emitBackground(deps, { type: "chatUpdated", chatId, automationDepth: turnCascadeDepth(prep) });
        }
      } catch (compactErr) {
        // FAILURE-HONEST: a thrown marker build (provider error OR empty generation) leaves the existing marker
        // untouched and surfaces the `compaction_failed` warning (the memory_build_failed mirror).
        await emitBackground(deps, { type: "warning", chatId, code: "compaction_failed" });
        // Rethrow so the span marks itself ERROR. Still fire-and-forget — the outer `.catch` below logs it.
        throw compactErr;
      } finally {
        compactionInFlight.delete(chatId);
      }
    }).catch((compactErr: unknown) => getLog(ctx.logger).warn({ err: compactErr, chatId }, "chat: managed compaction failed")),
  );
}

/** Mark the turn eligible to feed the player's queued d20 into its first skill check (D58) — only
 *  when its reply directly responds to the die-bearing latest user message (chat's slot-adjacency verdict). Sync
 *  in-memory flag keyed by `turnId`; null op / non-game ⇒ no-op. A later GM/auto round is never marked, so a
 *  stale die can't re-feed. */
function markRpgDiceEligible(ctx: EngineContext, prep: TurnPrep, turnId: ChatTurnId): void {
  if (prep.respondsToLatestUserTurn === true) {
    ctx.rpg?.markDicePreRollEligible(turnId);
  }
}

/** Scopes the loaded canon to the turn's context window: new-slot sees the full canon; append-variant
 *  regenerates from before the target slot unless it reads the target; continue sees up to and including it. */
function scopeCanon(canon: readonly MessageView[], persist: TurnPersist, target: SlotTarget | null): readonly MessageView[] {
  if (persist.mode === "new-slot" || target === null) {
    return canon;
  }
  return persist.mode === "append-variant" && !persist.readsTarget ? canon.filter((m) => m.seq < target.seq) : canon.filter((m) => m.seq <= target.seq);
}

/**
 * The `messages.seq` of the slot this turn's tokens stream INTO — the D16 classification anchor stamped on
 * every `delta` bus event (`ChatBusEvent`'s delta arm → `slotSeq`), so `substrate/auth::isBelowHistoryFloor`
 * can decide raw transcript text the same way it decides a `MessageView`. Same target resolution
 * `scopeCanon`/`commitGeneration` already use, no extra read:
 *
 *  • append-variant / continue ⇒ the LOADED target slot's own `seq` — so a host swiping or continuing a
 *    PRE-join slot streams below a clamped member's floor and is withheld (the leak this closes).
 *  • new-slot ⇒ the allocated tail `maxSeq + 1` (the same number `commitGeneration` gets as `nextSeq`) — at
 *    or above every present member's join floor, so a post-join turn streams to everyone entitled to it.
 *
 * Truthful, never fabricated. The one skew is the new-slot seq-unique retry (`commitGeneration` re-derives a
 * HIGHER head when a concurrent turn takes the seq): the row then lands ABOVE the announced anchor, so the
 * announcement errs toward withholding, never toward leaking.
 */
function resolveSlotSeq(persist: TurnPersist, target: SlotTarget | null, maxSeq: number): number {
  return persist.mode === "new-slot" || target === null ? maxSeq + 1 : target.seq;
}

/** The abort reason the heartbeat stamps onto its internal AbortController when the turn-lock is lost mid-turn.
 *  `signal.reason` carries it through `AbortSignal.any` to the provider stream, so the engine's catch can tell
 *  a lock-fault abort ("stale") from a caller cancel ("user"). */
class StaleLockAbort extends Error {
  constructor() {
    super("turn-lock lost mid-turn (stolen or gone)");
    this.name = "StaleLockAbort";
  }
}

/** Classify a post-turnStarted throw into its {@link TurnAbortReason}. An abort is proven only by a cancellation this
 *  engine owns, never by an error's name: an aborted signal, whose `reason` says which arm (`StaleLockAbort` is "stale",
 *  the registry's dispose is "shutdown", any other caller cancel is "user"), or chat's own typed `aborted` refusal,
 *  which is "stale" because both of its mint sites are a lost turn lock the heartbeat has not yet aborted. A throw with
 *  an un-aborted signal and no such refusal is a fault. A provider-side cancellation that is not ours becomes
 *  classifiable by a typed cause on the {@link StaleLockAbort} shape, never by re-reading a name. */
function abortReasonFor(err: unknown, signal: AbortSignal): TurnAbortReason {
  const failure = err instanceof GenerationObservationPersistenceError ? err.cause : err;
  if (failure instanceof ChatOperationError && failure.code === CHAT_OP_CODES.aborted) {
    return "stale";
  }
  if (signal.aborted) {
    return signal.reason instanceof StaleLockAbort ? "stale" : registryAbortReason(signal);
  }
  return "error";
}

/** The RESPONSE half of wire capture (`/api/_debug/wire/outcomes`). Called BEFORE the empty-generation guard
 *  so a REFUSED turn still leaves the record that explains it — the case the request-only ring could never
 *  answer. A no-op when compose wired no recorder (capture off); metadata + tool-call args, never prose.
 *  Its FAULT twin is {@link captureTurnFault} — this arm can only ever run on a pipeline that RESOLVED. */
function captureTurnOutcome(ctx: EngineContext, prep: TurnPrep, result: Awaited<ReturnType<typeof runTurnPipeline>>): void {
  const recordOutcome = ctx.recordTurnOutcome;
  if (recordOutcome === undefined) {
    return;
  }
  const economics = result.economics;
  recordOutcome({
    chatId: prep.claim.chatId,
    at: ctx.now(),
    model: economics?.model ?? null,
    disposition: "completed",
    finishReason: economics?.finishReason ?? null,
    stopReason: economics?.stopReason ?? null,
    terminalReason: economics?.terminalReason ?? null,
    contentChars: result.content.length,
    reasoningChars: result.reasoning?.length ?? 0,
    tokensOut: economics?.tokensOut ?? null,
    maxOutputTokens: economics?.maxOutputTokens ?? null,
    modelCalls: economics?.modelCalls ?? null,
    reasoningEffort: economics?.reasoningEffort ?? null,
    toolCalls: result.toolRecords.map((record) => ({ name: record.name, args: record.arguments })),
    // The RAW provider degradations, operator prose and all — the half the user's re-voiced chat warning
    // deliberately does not carry. This ring is where "which knob did the provider refuse, and what
    // did it clamp to" is answered after the fact.
    warnings: result.runnerWarnings.map((warning) => ({ code: warning.code, message: warning.message })),
    // Every other runner event as the runner reported it, the provider's own strings included: the room's
    // notices carry codes alone, so this record is where the refusal's category, the fallback and billed model
    // names, the denied tools and the runner's diagnostics are read.
    events: result.runnerEvents,
  });
}

/**
 * The `ProviderError` behind a thrown generation, or `null` when the throw did not come from the provider
 * layer at all (a DB fault, a bug, a `ChatOperationError`). The outcome ring reads the provider's
 * classification; credential strike-out belongs to the execution boundary.
 *
 * Walks the `.cause` chain rather than dereferencing once — the `classifyDomainError` precedent: a re-wrap
 * layer anywhere between the runner and this catch would otherwise erase the whole classification.
 */
function providerErrorOf(err: unknown): ProviderError | null {
  for (const link of causeChain(err)) {
    if (link instanceof ProviderError) {
      return link;
    }
    if (!(link instanceof Error)) {
      break;
    }
  }
  return null;
}

/**
 * The provider's OWN classification of a thrown turn, or `null`. NEVER re-derived: the fact is minted
 * inside infra (`ProviderError.terminalReason` is the raw backend terminal/subtype string, `kind` the
 * normalized collapse) and only threaded out here.
 */
function providerTerminalReason(err: unknown): string | null {
  const provider = providerErrorOf(err);
  return provider === null ? null : (provider.terminalReason ?? provider.kind);
}

/**
 * The FAULT half of the outcome ring — the row an operator actually goes looking for.
 *
 * WHY IT EXISTS (reproduced 3/3): `captureTurnOutcome` runs only
 * after `runTurnPipeline` RESOLVES, so a turn that THREW could not leave a `/api/_debug/wire/outcomes` row
 * by construction. A live 110-second agent-sdk turn ended `terminalReason:"api_error"`, logged loudly to
 * pino — and left the outcome ring at `count:0` while the client got a bare 500. Every field the reader
 * needs already existed one layer down; nothing recorded it.
 *
 * WHAT IT CAN HONESTLY SAY: the turn's identity + route + the error's own classification. It deliberately
 * does NOT fabricate the generation numbers (`tokensOut`/`maxOutputTokens`/`modelCalls`/finish reasons) —
 * a faulted turn produced no `final` chunk, so the engine holds none of them, and a zero here would read as
 * a measurement rather than an absence (the "absent data renders absent, never floor-synthesized" rule).
 * `model` + `reasoningEffort` come off `prep` (the REQUESTED route): a faulted turn applied nothing, so the
 * requested effort is the only honest fact this RING can carry. The effort is the STATED one (D68): the
 * pipeline strips a control the model does not take before it sends, so a record naming the preset's raw value
 * would name an effort the model never received. The success arm differs on purpose — its
 * `economics.reasoningEffort` is the APPLIED effort compose reads off `ChatResult.appliedEffort`, and the
 * variant ROW records that; the ring is diagnostics, not the record.
 *
 * THROW-SAFE BY CONSTRUCTION (emits-are-total): an observability write must never mask or replace the
 * original error, so the whole body is wrapped. A recorder failure degrades to a warn line and the caller's
 * rethrow proceeds untouched.
 */
function captureTurnFault(ctx: EngineContext, prep: TurnPrep, err: unknown, reason: TurnAbortReason): void {
  const recordOutcome = ctx.recordTurnOutcome;
  if (recordOutcome === undefined) {
    return;
  }
  try {
    recordOutcome({
      chatId: prep.claim.chatId,
      at: ctx.now(),
      model: prep.connection.model,
      disposition: reason,
      finishReason: null,
      stopReason: null,
      terminalReason: providerTerminalReason(err) ?? reason,
      contentChars: 0,
      reasoningChars: 0,
      tokensOut: null,
      maxOutputTokens: null,
      modelCalls: null,
      reasoningEffort: statedOnConnection(prep.assembleContext.promptConfig.params, prep.connection).effort ?? null,
      toolCalls: [],
      // A fault threw out of the pipeline, so no warning or runner event it may have carried survived to this arm.
      warnings: [],
      events: [],
    });
  } catch (recordErr) {
    getLog(ctx.logger).warn(
      { err: recordErr, chatId: prep.claim.chatId },
      "chat: the turn-fault outcome record failed (the original turn error is unaffected)",
    );
  }
}

/** §6.7 — ABSORB the pictures the model emitted inside its own reply: store each under the ROOM HOST, then
 *  splice its `![alt](asset:<id>)` span into the body where it arrived. Returns the turn result the commit
 *  persists plus the ids that commit must link.
 *
 *  IT RUNS BEFORE {@link assertGeneratedContent}, and that ordering is the feature: a picture-only reply
 *  (bytes, no prose) is a real answer from an image-output model, and the spans ARE its body — the same rule
 *  `verbs/post-narrator-message.ts` states for a media-only illustration post (D124: media-only counts). Run
 *  after the assert, the turn would be refused as prose-less with the pictures already paid for.
 *
 *  SEQUENTIAL, not `Promise.all`: each store is a CAS write, the count is small (a picture or two per reply),
 *  and arrival order is what the splice depends on.
 *
 *  A STORE THAT REFUSES LOSES THAT PICTURE ONLY. No span is emitted for it, so canon never names an asset
 *  that does not exist, and the prose — which is the product — commits untouched. The user is told ONCE per
 *  turn (`reply_image_failed`), never once per picture: one turn's author is owed one notice.
 *
 *  STORE-THEN-LINK, and a crash between them leaves an UNREFERENCED blob rather than a link pointing at
 *  nothing — the deliberate direction, and the same one `imagery/verbs/run-generation.ts` states for its
 *  own pair. The orphan is swept by the weekly `assets-gc` past its put→link grace; the inverse would be a
 *  message whose body names an asset that was never written. */
async function absorbInlineReplyImages(
  ctx: EngineContext,
  deps: EngineDeps,
  prep: TurnPrep,
  turn: { readonly result: Awaited<ReturnType<typeof runTurnPipeline>>; readonly toolPictures: readonly HostOwnedAssetId[] },
): Promise<{ result: Awaited<ReturnType<typeof runTurnPipeline>>; assetIds: readonly AssetId[] }> {
  const { result, toolPictures } = turn;
  // The image tool's pictures are already stored under the room host, the brand's one mint says so, and a handoff
  // settles a turn before the host can change (D332). The reply attaches them after its prose, through the same
  // splice and `inline-reply` link, each once: two calls can reuse one picture.
  const ownedToolPictures = [...new Set(toolPictures)];
  if (result.replyImages.length === 0 && ownedToolPictures.length === 0) {
    return { result, assetIds: [] };
  }
  const placed: PlacedInlineImage[] = [];
  let refused = 0;
  for (const image of result.replyImages) {
    // The HOST owns the bytes (§6.7): `GET /api/blob/:hash` is owner-gated (D21), so a picture stored under a
    // member funder would render for that member alone in a shared room.
    const stored = await ctx.storeInlineReplyImage(prep.runAsUserId, image, prep.signal, turnCascadeDepth(prep));
    if (stored === null) {
      refused += 1;
      continue;
    }
    placed.push({
      assetId: stored.assetId,
      eventOrdinal: image.eventOrdinal,
      atChars: image.atChars ?? result.content.length,
      ...(image.thoughtSignature === undefined ? {} : { thoughtSignature: image.thoughtSignature }),
    });
  }
  if (refused > 0) {
    await deps.emit({ type: "warning", chatId: prep.claim.chatId, code: "reply_image_failed" });
  }
  placed.push(...ownedToolPictures.map((assetId) => ({ assetId, atChars: result.content.length })));
  const projection = projectInlineReplyImages(
    result.content,
    placed,
    result.toolRecords.flatMap((record) => (record.textOffset === undefined ? [] : [record.textOffset, record.exchangeTextEnd ?? record.textOffset])),
    result.toolRecords.flatMap((record) =>
      record.textOffset === undefined
        ? []
        : [
            record.callOrdinal === undefined ? undefined : result.toolEvents.get(record.callOrdinal),
            record.exchangeOrdinal === undefined ? undefined : result.exchangeEnds.get(record.exchangeOrdinal),
          ],
    ),
  );
  let boundary = 0;
  return {
    result: {
      ...result,
      content: projection.content,
      toolRecords: result.toolRecords.map((record) => {
        if (record.textOffset === undefined) {
          return record;
        }
        const textOffset = projection.offsets[boundary++];
        const end = projection.offsets[boundary++];
        return {
          ...record,
          textOffset: textOffset ?? record.textOffset,
          ...(record.exchangeTextEnd === undefined ? {} : { exchangeTextEnd: end ?? record.exchangeTextEnd }),
        };
      }),
      imageSignatures: placed.flatMap((image) =>
        image.thoughtSignature === undefined ? [] : [{ assetId: image.assetId, thoughtSignature: image.thoughtSignature }],
      ),
    },
    assetIds: placed.map((p) => p.assetId),
  };
}

/**
 * The EMPTY-GENERATION guard (VER-1b). A completion that produced no prose is NOT a reply, and committing one
 * is the observed defect: the variant lands invisible AND — on a swipe — the slot's `selectedVariantId` flips
 * to it, hiding the real prose siblings behind a blank bubble (evidence: a tool-only completion on a wire that
 * silences prose when `tools[]` ride). So the turn FAILS loudly and writes NOTHING: no variant, no stats delta,
 * no pointer flip. The pointer is only ever moved by the commit batch (`appendVariantStatements` inserts the
 * variant and flips in ONE `db.batch`), so refusing before the commit is what leaves the PRIOR variant selected
 * — there is no optimistic flip to undo.
 *
 * ZERO-content ONLY. A PARTIAL generation is real content the user may want and commits normally; an ABORT
 * (caller cancel / stale lock) never reaches here at all — the pipeline throws and `executeTurn`'s catch
 * commits nothing, whether or not tokens streamed.
 *
 * There is no longer any exempt empty-slot path to carve out: rpg's deliberate content-less "state anchor"
 * slots are gone (D124 — hand state is a message-less `rpg_snapshots` row), and `postNarratorMessage` itself
 * now refuses a blank post. Empty canon content is uniformly a defect, wherever it is written.
 */
function assertGeneratedContent(result: Awaited<ReturnType<typeof runTurnPipeline>>, chatId: ChatId, logger: Logger): void {
  if (result.content.trim().length > 0) {
    return;
  }
  // OBSERVABILITY, before the throw. `ChatOperationError` surfaces to the client through tRPC and lands in NO
  // server log, so a refusal used to leave zero trace: no finish reason, no tool count, nothing to tell a
  // tool-only completion apart from a provider that returned nothing at all. Diagnosing one meant asking the
  // operator what they saw in the browser. These are exactly the fields that discriminate the causes.
  //
  // `toolRecords` is 0 on a FOLDED rpg turn by construction (its terminal tools deliberately land no
  // `ToolCallRecord` — the character turn is tool-less on the variant), so read `finishReason` as the tell
  // there: a tool-terminated turn with empty prose is the VER-1b tool-only completion.
  const economics = result.economics;
  getLog(logger).warn(
    {
      event: "chat.generation.empty",
      chatId,
      finishReason: economics?.finishReason ?? null,
      stopReason: economics?.stopReason ?? null,
      toolRecords: result.toolRecords.length,
      reasoningChars: result.reasoning?.length ?? 0,
      tokensOut: economics?.tokensOut ?? null,
      maxOutputTokens: economics?.maxOutputTokens ?? null,
      reasoningEffort: economics?.reasoningEffort ?? null,
    },
    "chat: the model produced no prose — turn REFUSED, nothing written (VER-1b empty-generation guard)",
  );
  const { message, detail } = emptyGenerationFailure(result);
  throw new ChatOperationError(CHAT_OP_CODES.emptyGeneration, message, detail);
}

/** `finishReason` is the NORMALIZED tuple (every wire folds its raw `stop_reason` onto it in the runtime), so
 *  "the output budget ran out" and "the model stopped to call tools" are ONE member each — the raw word is
 *  opaque provenance and is never consulted here (§5.3c class 4). */
const BUDGET_FINISH_REASON: NormalizedFinishReason = "length";
const TOOL_FINISH_REASON: NormalizedFinishReason = "tool";
/** The reasons that end a reply mid-output. `null` and `other` say nothing, so they do not excuse an unfinished tag. */
const CUT_OFF_FINISH_REASONS: ReadonlySet<NormalizedFinishReason> = new Set<NormalizedFinishReason>([BUDGET_FINISH_REASON, "filter"]);

/**
 * WHAT HAPPENED, not "no text" (dogfood EMPTYGEN-REASONING). The single generic string cost this project a
 * multi-day misdiagnosis: three distinct failures — a model that discharged the turn into tool calls, a model
 * that spent its whole budget thinking, and a provider that returned nothing at all — presented to the operator
 * as one indistinguishable sentence, and the server logged none of them. The observability half shipped first
 * (the warn above); this is the half the person in the browser reads.
 *
 * Each arm names the cause AND the lever, because an error a user can act on is worth more than an accurate
 * one they cannot. The turn-is-unchanged clause is kept on every arm — it is the reassurance that matters most
 * at the moment of failure, and it was the one genuinely good thing about the old string.
 */
function emptyGenerationFailure(result: Awaited<ReturnType<typeof runTurnPipeline>>): { readonly message: string; readonly detail: DomainOperationDetail } {
  const unchanged = "nothing was written (the previous reply is unchanged)";
  const finish = result.economics?.finishReason ?? null;
  if (finish === BUDGET_FINISH_REASON) {
    // On a reasoning wire `maxOutputTokens` caps THINKING AND RESPONSE TOGETHER, so a model at medium effort
    // can spend the entire budget deliberating and emit no prose at all. Naming the number is the point: the
    // fix is the preset's, and a user told "no text" has no way to find it.
    const cap = result.economics?.maxOutputTokens;
    const capText = cap === null || cap === undefined ? "its output limit" : `its output limit of ${String(cap)} tokens`;
    return {
      message: `the model used ${capText} before writing any of the reply — raise the preset's max output tokens (with reasoning on, that limit covers the model's thinking too), ${unchanged}`,
      detail:
        cap === null || cap === undefined ? { cause: EMPTY_GENERATION_CAUSE.outputLimit } : { cause: EMPTY_GENERATION_CAUSE.outputLimit, maxOutputTokens: cap },
    };
  }
  if (finish === TOOL_FINISH_REASON) {
    // Reached only when RECOVERY did not apply or did not rescue it: the folded path re-runs this turn for its
    // narrative (`recover-narrative.ts`), so this arm now means the model called tools and then declined to
    // narrate TWICE, or that tools rode on a path with no recovery channel.
    return { message: `the model answered with tool calls and no story text, ${unchanged}`, detail: { cause: EMPTY_GENERATION_CAUSE.toolCalls } };
  }
  return { message: `the model returned no text — ${unchanged}`, detail: { cause: EMPTY_GENERATION_CAUSE.noText } };
}

/** This turn's cascade depth: a human turn is 0; an automation/plugin-initiated turn
 *  carries `parent + 1` on `prep`. Extracted so the nullish default stays OUT of `executeTurn`'s cognitive
 *  budget — the value rides the `turnAborted` event (most aborts commit no reply slot to read depth back from). */
function turnCascadeDepth(prep: TurnPrep): number {
  return prep.automationDepth ?? 0;
}

/** Per-speaker witnessed recall (D6): re-resolve `{{memory}}` for THIS speaker's own egocentric bucket,
 *  horizon-filtered by its join/leave presence, and return a fresh assembleContext with that `memory`.
 *
 *  GATED to a genuinely SCOPED per-speaker turn voiced by a real seated character:
 *    • `shape.cardScope === "scoped"` — merged/narrator/solo keep the round-level shared recall (the synthetic
 *      group char has no participant seat → no horizons; scoping it would erase the bucket). Narrator resolves
 *      to `cardScope: "merged"` (round.ts maps any non-per-speaker output → "merged"), so it never reaches the
 *      scoped branch — the merged view is correct there.
 *    • the speaker is a real character (`speakerCharacterId !== null`) — an agent seat has no memory bucket.
 *    • `memoryRecall` was staged (memory on + a character to key on).
 *  Any gate off ⇒ the round-level ctx passes through UNCHANGED (byte-identical). A speaker present since the
 *  chat opened resolves the SAME pool as the round-level recall (its horizon covers everything) — no
 *  regression; only a late-joiner / kicked-rejoined speaker sees a filtered, egocentric memory. */
async function resolveSpeakerMemory(deps: EngineDeps, prep: TurnPrep): Promise<AssembleContext> {
  const speakerCharId = prep.speakerCharacterId;
  const recall = prep.memoryRecall;
  if (prep.shape?.cardScope !== "scoped" || speakerCharId === null || recall === undefined || recall === null) {
    if (recall !== undefined && recall !== null) {
      await emitRetrievalWarningsOnce(deps, prep.claim.chatId, recall.warningEpisode);
    }
    return prep.assembleContext;
  }
  const witnessing = await deps.loadWitnessHorizons(prep.claim.chatId, speakerCharId);
  const recalled = await deps.recallMemory({
    scope: { chatId: prep.claim.chatId, scopedCharacterId: speakerCharId, isGroup: true },
    hostUserId: recall.hostUserId,
    groupCharacterId: recall.groupCharacterId,
    signal: prep.signal,
    witnessing,
    config: recall.config,
    recent: recall.recent,
    names: recall.names,
    warningEpisode: recall.warningEpisode,
    ...(recall.liveWindowCutoffSeq !== undefined ? { liveWindowCutoffSeq: recall.liveWindowCutoffSeq } : {}),
  });
  await emitRetrievalWarningsOnce(deps, prep.claim.chatId, recall.warningEpisode);
  // The per-speaker recall REPLACES the round-level one, so its trace replaces the round-level trace too —
  // the ctx a speaker's BUILD reads must explain the memory that speaker actually got.
  return { ...prep.assembleContext, memory: recalled.text, memoryTrace: recalled.trace };
}

/** The engine owns the typed bus literals and emits only after `turnStarted`; the shared episode owns
 * round-level/per-speaker/databank dedupe for this turn.
 *
 * THREE CLASSES, DRAINED INDEPENDENTLY. `retrieval_index_unavailable` says the owner's vector space
 * could not be queried at all, so `{{memory}}` and/or `{{databank}}` came back empty;
 * `memory_rerank_unavailable` and `databank_rerank_unavailable` say that slot DID retrieve and only lost the
 * cross-encoder order. A turn can hit all of them, and collapsing them would tell a user their reranker failed when they have no queryable index. */
async function emitRetrievalWarningsOnce(deps: EngineDeps, chatId: ChatId, episode: TurnRetrievalWarningEpisode): Promise<void> {
  if (episode.takeIndexUnavailable()) {
    await deps.emit({ type: "warning", chatId, code: "retrieval_index_unavailable" });
  }
  if (episode.takeRerankUnavailable()) {
    await deps.emit({ type: "warning", chatId, code: "memory_rerank_unavailable" });
  }
  if (episode.takeDatabankRerankUnavailable()) {
    await deps.emit({ type: "warning", chatId, code: "databank_rerank_unavailable" });
  }
}

/** Tell the host which of their regex scripts this round's passes did not apply, each script and cause once; a
 *  later speaker of the same round adds only what is new. Drained before the turn's terminal, so the warning lands
 *  with the turn it belongs to. Past the episode's cap the rest arrive as one count. Host-only on every delivery path
 *  (`stripChatEventForMember`). */
async function emitRegexNotices(deps: EngineDeps, prep: TurnPrep): Promise<void> {
  for (const notice of prep.regexNotices?.take() ?? []) {
    await deps.emit({ type: "warning", chatId: prep.claim.chatId, ...notice });
  }
}

/** What the PRE-START half resolved: the loaded write target (null for a new slot). */
interface PreStartResolution {
  readonly target: NonNullable<Awaited<ReturnType<typeof loadSlotTarget>>> | null;
}

/** The PRE-START half of the lifecycle: resolve the persist target, then run the security belts. Every throw
 *  here happens BEFORE `turnStarted` — a refusal, not an aborted turn. Extracted so {@link executeTurn} can
 *  wrap exactly this region in the accepted-slot close (and to keep its complexity budget). */
async function runPreStart(ctx: EngineContext, prep: TurnPrep, persist: TurnPersist): Promise<PreStartResolution> {
  // append-variant/continue load the write target before turnStarted — a missing target is a pre-start
  // refusal (leak-free NOT_FOUND). Resolved FIRST (before the consent/budget belts) so the agent-speaker id +
  // its connection are known while the belts still gate — a refused turn never debits budget, and the belt
  // sees the ACTUAL connection.
  const target = persist.mode === "new-slot" ? null : ((await loadSlotTarget(ctx.db, prep.claim.chatId, persist.targetMessageId)) ?? null);
  if (persist.mode !== "new-slot" && target === null) {
    throw new ChatNotFoundError(prep.claim.chatId);
  }
  // No separate spend belt runs here: accepting the host seat accepts liability for turns in the room, and
  // the already-resolved host connection is frozen on the prep.
  return { target };
}

/** Closes the client turn slot a PRE-START refusal would otherwise strand OPEN (a stuck Stop button). Fires
 *  ONLY for a turn whose caller announced its acceptance (`prep.acceptedTurnId` — the verb emitted
 *  `turnAccepted`); a turn nobody accepted keeps the historical bus-silent refusal.
 *
 *  `reason:"error"` — a refusal is a fault, not a cancel: it is never the caller's Stop (that arrives through
 *  `prep.signal`, post-start), and it is not the heartbeat's lock-loss "stale". The client's bus notice is
 *  deliberately silent for "error" because the coded throw ALSO rides the caller's tRPC error boundary
 *  (`turn-abort-notice.ts` — notifying on both paths double-toasts); the slot still closes.
 *  Depth rides `TurnPrep.automationDepth` so an automation-initiated refusal is a depth ≥ 1 `turnAborted`
 *  fact and the cascade guard suppresses non-opted retry rules exactly as it does for a real abort. */
async function closePreStartRefusal(deps: EngineDeps, prep: TurnPrep): Promise<void> {
  // A send's USER_INPUT pass ran before this refusal, and its row is already canon.
  await emitRegexNotices(deps, prep);
  if (prep.acceptedTurnId === undefined) {
    return;
  }
  await deps.emit({
    type: "turnAborted",
    chatId: prep.claim.chatId,
    turnId: prep.acceptedTurnId,
    intent: KIND_TO_INTENT[prep.kind],
    reason: "error",
    automationDepth: turnCascadeDepth(prep),
  });
}

/** The bytes that precede a continue's first token in its committed body, delimiter included. */
function continuedBodyOf(prep: TurnPrep, persist: TurnPersist, target: SlotTarget | null): string | undefined {
  return persist.mode === "continue" && target !== null ? target.content + continuePostfixDelimiter(prep) : undefined;
}

/** The id the room knows this turn by. A round's speakers share their acceptance's, so it is not always `turnId`. */
function announcedTurn(prep: TurnPrep, turnId: ChatTurnId): ChatTurnId {
  return prep.acceptedTurnId ?? turnId;
}

/** The tail seq and generation start a kept stopped reply commits under, fixed when generation began. */
interface StoppedCommitWindow {
  readonly nextSeq: number;
  readonly genStartedAt: number;
}

/** A reply whose stream finished before the caller's Stop reached the commit, with its stored pictures. */
interface FinishedGeneration {
  readonly result: Awaited<ReturnType<typeof runTurnPipeline>>;
  readonly inlineReplyAssetIds: readonly AssetId[];
  readonly genFinishedAt: number;
}

/**
 * What a cut turn keeps, with the abort `reason` that cut it. `cut` is the text a Stop or a shutdown cut
 * mid-stream: no finish arrived, so it stores as stopped with the cut call estimated. `finished` is a reply the
 * provider had already finished when the cut landed: it stores the provider's own finish and measured spend,
 * because that is what happened to the text.
 */
type KeptReply = { readonly reason: TurnAbortReason } & (
  | { readonly kind: "cut"; readonly stopped: StoppedTurn }
  | ({ readonly kind: "finished" } & FinishedGeneration)
);

/**
 * A CUT KEEPS WHAT STREAMED (owner ruling): the caller's Stop, and a server shutdown, which stores `shutdown`
 * on the reply's terminal reason and on the `turnAborted` it closes with, so it never reads as the member's Stop.
 * The text so far commits as the reply through the same
 * write a finished reply takes (the message cap, the lock-holder fence, stats, the paid observations): a cut
 * reply marked stopped on its terminal reason, a reply that finished before the Stop under its own finish.
 * Then the turn closes as the abort it is: `messageCommitted` first, so every member's live stream and durable
 * replay carry the row before `turnAborted` with the cutting reason closes the slot.
 *
 * WHAT A STOPPED REPLY DOES NOT START, each a ruling:
 *  • no rpg state round and no game write: its staged writes clear as on any abort; a continue that completes
 *    the reply runs the round.
 *  • no `turnCompleted`, so no reply-complete automation; `messageCommitted` still fires, the reply being a
 *    real message.
 *  • no post-turn memory build or managed compaction: a Stop ends the generation work it asked for. The kept
 *    row is ordinary canon, so the next build reads it like any other.
 *  • no pictures it has not stored: storing one runs under the turn's signal, which the Stop already ended.
 *    A finished reply links the pictures stored before the Stop, since its body already names them.
 *
 * A commit the write refuses settles as that refusal: a lost lock is the stale abort, anything else throws.
 */
async function keepStoppedReply(args: {
  readonly ctx: EngineContext;
  readonly deps: OwnedEngineDeps;
  readonly prep: TurnPrep;
  readonly persist: TurnPersist;
  readonly target: SlotTarget | null;
  readonly observations: GenerationObservationSession;
  readonly announcedTurnId: ChatTurnId;
  readonly turnId: ChatTurnId;
  readonly kept: KeptReply;
  readonly window: StoppedCommitWindow;
}): Promise<TurnOutcome> {
  const { ctx, deps, prep, kept, announcedTurnId, turnId } = args;
  const intent = KIND_TO_INTENT[prep.kind];
  const automationDepth = turnCascadeDepth(prep);
  // A finished reply's warnings went out before the Stop landed.
  if (kept.kind === "cut") {
    await emitCapabilityDropWarnings(deps.emit, prep.claim.chatId, kept.stopped.result);
  }
  let view: MessageView;
  // The committed reply carries the cut call's leg, so a failure after its batch landed must not record that call again.
  const commit = { landed: false };
  try {
    view = await commitGeneration({
      observations: args.observations,
      announcedTurnId,
      ctx,
      deps,
      prep,
      persist: args.persist,
      target: args.target,
      result: kept.kind === "cut" ? kept.stopped.result : kept.result,
      inlineReplyAssetIds: kept.kind === "cut" ? [] : kept.inlineReplyAssetIds,
      nextSeq: args.window.nextSeq,
      genStartedAt: args.window.genStartedAt,
      genFinishedAt: kept.kind === "cut" ? ctx.now() : kept.genFinishedAt,
      kept,
      onCommitted: () => {
        commit.landed = true;
      },
    });
  } catch (commitErr) {
    const reason: TurnAbortReason = commitErr instanceof ChatOperationError && commitErr.code === CHAT_OP_CODES.aborted ? "stale" : "error";
    // Only a reply that did not commit leaves the cut call's estimate unrecorded.
    if (kept.kind === "cut" && !commit.landed) {
      await recordCutCall(ctx, prep, args.observations, { stopped: kept.stopped, reason });
    }
    await deps.emit({ type: "turnAborted", chatId: prep.claim.chatId, turnId: announcedTurnId, intent, reason, automationDepth });
    fireRpgTurnAborted(ctx, prep.claim.chatId, turnId, reason);
    if (reason === "error") {
      throw commitErr;
    }
    return abortedOutcome(reason);
  }
  await deps.emit({ type: "turnAborted", chatId: prep.claim.chatId, turnId: announcedTurnId, intent, reason: kept.reason, automationDepth });
  fireRpgTurnAborted(ctx, prep.claim.chatId, turnId, kept.reason);
  await ctx.emitChatChanged(prep.claim.chatId);
  return { messages: [view], aborted: true, abortReason: kept.reason };
}

/** The reply a cut keeps, or null when no prose had streamed. A stop raised mid-stream carries its cut
 *  text; any other failure under the cut (the commit fence, picture storage, the recovery pass) landed after the
 *  stream finished, so the finished reply is the one kept. */
function keptReplyOf(failure: unknown, finished: FinishedGeneration | null, reason: TurnAbortReason): KeptReply | null {
  if (failure instanceof StoppedTurn) {
    return holdsReplyProse(failure.result.content) ? { reason, kind: "cut", stopped: failure } : null;
  }
  return finished !== null && holdsReplyProse(finished.result.content) ? { reason, kind: "finished", ...finished } : null;
}

/** The post-start abort, classified once: a fault row first, then a Stop or a shutdown keeps what streamed, and every
 *  other abort (and a cut before any prose) closes the turn with nothing kept. Lifted out of {@link executeTurn},
 *  which sits at its complexity ceiling. */
async function settleAbortedTurn(args: {
  readonly ctx: EngineContext;
  readonly deps: OwnedEngineDeps;
  readonly prep: TurnPrep;
  readonly persist: TurnPersist;
  readonly target: SlotTarget | null;
  readonly observations: GenerationObservationSession;
  readonly announcedTurnId: ChatTurnId;
  readonly turnId: ChatTurnId;
  readonly abortDepth: number;
  readonly failure: unknown;
  readonly window: StoppedCommitWindow | null;
  /** The reply as it stood when its stream finished; null while it still streams. */
  readonly finished: FinishedGeneration | null;
  /** The stop the stream raised, before the text cap renamed it; null when no stop cut a call. */
  readonly stopped: StoppedTurn | null;
}): Promise<TurnOutcome> {
  const { ctx, deps, prep, failure, announcedTurnId, turnId } = args;
  const intent = KIND_TO_INTENT[prep.kind];
  const reason = abortReasonFor(failure, prep.signal);
  // The FAULT row in the wire-outcome ring. FIRST, before the bus emit and the rpg flush:
  // those are awaited/injected and can themselves fail, and the row explaining WHY the turn died must not
  // be hostage to them. Itself throw-safe (see `captureTurnFault`).
  captureTurnFault(ctx, prep, failure, reason);
  // The passes that ran before the abort still skipped what they skipped, and the user row may already be canon.
  await emitRegexNotices(deps, prep);
  const kept = abortKeepsStreamedText(reason) ? keptReplyOf(failure, args.finished, reason) : null;
  if (kept !== null && args.window !== null) {
    return await keepStoppedReply({ ...args, kept, window: args.window });
  }
  if (args.stopped !== null) {
    await recordCutCall(ctx, prep, args.observations, { stopped: args.stopped, reason });
  }
  // Carry the aborting turn's OWN cascade depth: this abort commits no reply
  // slot, so the automation fact-resolver cannot read this back through `getTurnOrigin` — it must ride the
  // event. A depth ≥ 1 abort (this turn was itself automation-initiated) makes the `turnAborted` fact depth
  // ≥ 1, so the cascade guard suppresses non-opted `turnAborted` rules (closes the retry-on-failure self-loop).
  await deps.emit({ type: "turnAborted", chatId: prep.claim.chatId, turnId: announcedTurnId, intent, reason, automationDepth: args.abortDepth });
  // CLEAR the turn's staged tool writes on every abort path (user/stale/error) so a dead turn never flushes
  // into the next turn on this chat (D58 hardening a).
  fireRpgTurnAborted(ctx, prep.claim.chatId, turnId, reason);
  if (reason === "error") {
    throw failure;
  }
  return abortedOutcome(reason);
}

/** The turn body, parametrized by persist mode + lock-freedom: security belts → resolve persist target →
 *  turnStarted → assemble/generate → persist → turnCompleted. On a post-start error: emit turnAborted then
 *  rethrow. Pre-start refusals throw a coded error and emit nothing — except the accepted-slot close
 *  ({@link closePreStartRefusal}). */
async function executeTurn(ctx: EngineContext, deps: OwnedEngineDeps, prep: TurnPrep): Promise<TurnOutcome> {
  // Absent persist mode = a new assistant slot.
  const persist: TurnPersist = prep.persist ?? { mode: "new-slot", role: "assistant" };
  const { target } = await runPreStart(ctx, prep, persist).catch(async (err: unknown) => {
    // PRE-START refusal: nothing started, so the engine's post-start catch below never runs — close the
    // caller's accepted slot here or it strands open.
    await closePreStartRefusal(deps, prep);
    throw err;
  });
  const connection = prep.connection;

  const intent = KIND_TO_INTENT[prep.kind];
  // This turn's OWN cascade depth, resolved once — a human turn is 0, an
  // automation/plugin-initiated turn carries its parent+1. Rides `turnAborted` (below) so the automation
  // fact-resolver can gate the cascade without a reply slot to read `getTurnOrigin` off (there is none on abort).
  const abortDepth = turnCascadeDepth(prep);
  // The turn's ephemeral identity (D58) — minted once, threaded to the tool-exec frame + the rpg
  // turn-end hooks so a turn-scoped registrant correlates the turn's tool writes to its commit/abort flush.
  const turnId = ctx.newChatTurnId();
  const announcedTurnId = announcedTurn(prep, turnId);
  const observations = createGenerationObservationSession(ctx, observationParentOf(prep.claim.chatId, turnId, target));
  markRpgDiceEligible(ctx, prep, turnId);
  await deps.emit(
    {
      type: "turnStarted",
      chatId: prep.claim.chatId,
      turnId: announcedTurnId,
      intent,
      api: connection.api,
      provider: connection.provider.id,
      model: connection.model,
      speakerCharacterId: prep.speakerCharacterId,
      targetMessageId: persist.mode === "new-slot" ? null : persist.targetMessageId,
    },
    continuedBodyOf(prep, persist, target),
  );

  // `runTurnPipeline` invokes onDelta synchronously while durable chat emission is asynchronous. Keep the
  // tail outside the try so BOTH success and failure terminals must drain it; otherwise a partial stream that
  // throws can publish turnAborted before its already-observed delta reaches the durable bus.
  let deltaTail: Promise<void> = Promise.resolve();
  const streamCap = createStreamCap(prep.signal, persist, target);
  // Set once generation starts: the seq and window a kept stopped reply commits under.
  let generating: StoppedCommitWindow | null = null;
  // Set once the stream finished: the reply a Stop landing before the commit keeps.
  let finished: FinishedGeneration | null = null;
  try {
    // PRE-TURN managed-compaction arm (the wedge-state fix): a chat whose context ALREADY overflows the window
    // makes the model fail, and the post-turn arm never runs on a failed turn — so compact BEFORE dispatch when
    // the cumulative estimate already crossed the threshold. Awaited + failure-honest (a failed pre-turn
    // compaction logs and proceeds, never blocks the turn). Returns the reloaded canon + a marker overlay (null
    // when no pre-turn compaction ran) so this turn's assembly already reflects the advanced coverage.
    const pre = await runPreTurnCompaction(ctx, deps, prep);
    const { canonAll, maxSeq, compactionOverlay } = pre;
    // The D16 classification anchor stamped on every `delta` this turn publishes (see `resolveSlotSeq`).
    const slotSeq = resolveSlotSeq(persist, target, maxSeq);
    // Builds the per-chat identity producer from the full loaded canon's distinct characterId/personaId
    // stamps, engine-side (the ids aren't knowable in turn prep) — projected through the names-only arm.
    const historyMacroNames: HistoryMacroNames = buildIdentityNameContext(await loadChatIdentityProducer(ctx.ownerReads, { messages: canonAll }));
    // Per-speaker witnessed recall (D6): a scoped round's each speaker recalls its OWN egocentric memory,
    // horizon-filtered by ITS join/leave presence — so a late joiner never recalls scenes before it arrived.
    // Merged/narrator/solo/agent turns keep the round-level `memory` (byte-identical). A fresh shape, never a
    // mutation of the immutable ctx (§5, the speaker-card precedent). A pre-turn compaction overlays its fresh
    // marker + coverage stamp onto the ctx so THIS turn's assembly already excludes the covered rows.
    const speakerAssembleContext = applyCompactionOverlay(await resolveSpeakerMemory(deps, prep), compactionOverlay);
    // The engine measures the wall-clock window around the role call and stamps it on the variant.
    const genStartedAt = ctx.now();
    generating = { nextSeq: maxSeq + 1, genStartedAt };
    // This generation's own collection of the image tool's pictures, so a group round's speakers never pool them.
    // The prose-less recovery pass reuses the pipeline arguments with the tools removed, so pass 1's pictures land.
    const toolPictures: HostOwnedAssetId[] = [];
    // `runTurnPipeline`'s delta callback is synchronous, but chat emission is a durable-first Promise. Own an
    // ordered tail for this turn: every delta waits for the previous append, and the drain is awaited below
    // before any commit/terminal event. A rejection remains on the tail and fails the turn — a missing durable
    // delta followed by terminal success would be a corrupt replay history, not a recoverable background fault.
    // Held as a named value, not inlined into the call: the prose-less RECOVERY pass re-runs THIS turn from
    // exactly these arguments with two overrides (`recover-narrative.ts`), and a second hand-built literal
    // would be a second definition of the turn, free to drift.
    const pipelineArgs = {
      assembly: deps.assembly,
      logger: ctx.logger,
      onObservedResult: observations.onObservedResult,
      passageCounter: ctx.passageCounter,
      onFitNotice: (code): Promise<void> => emitBackground(deps, { type: "warning", chatId: prep.claim.chatId, code }),
      wordedIntent: ctx.wordedIntent,
      runChatTurn: watchProviderWait(ctx.runChatTurn, ctx.timers.timeout, (phase): void =>
        deps.emitProviderWait({ type: "providerWait", chatId: prep.claim.chatId, turnId: announcedTurnId, phase }),
      ),
      attachmentQuality: prep.attachmentQuality,
      now: ctx.now,
      random: ctx.prng,
      openRegexPass: ctx.openRegexPass,
      regexNotices: prep.regexNotices,
      resolveImageUrl: (ref): Promise<ResolvedMediaRef | null> =>
        ctx.resolveImageUrl({ chatId: prep.claim.chatId, ref, quality: prep.attachmentQuality, signal: prep.signal }),
      loadContentSignatures: (): Promise<ReadonlyMap<MessageId, ContentSignatures>> => loadCanonContentSignatures(ctx.db, prep.claim.chatId),
      // §8.8: the `conversation` carry source, LAZY — the pipeline calls it only on that rung.
      loadReasoningParts: (): Promise<ReadonlyMap<MessageId, readonly ChatReasoningPart[]>> => loadCanonReasoningParts(ctx.db, prep.claim.chatId),
      loadProviderItems: (): Promise<ReadonlyMap<MessageId, readonly ProviderExecutedItem[]>> => loadCanonProviderItems(ctx.db, prep.claim.chatId),
      loadCues: (): Promise<ReadonlyMap<MessageId, DeliveredCue>> => loadCanonCues(ctx.db, prep.claim.chatId),
      // §6.7: the inline-reply origin set the CONVERT seam's media fence reads, LAZY and chat-scoped — the
      // pipeline asks only when an assistant row actually carries an `asset:` span.
      loadInlineReplyAssetIds: (): Promise<ReadonlyMap<MessageId, ReadonlySet<AssetId>>> => loadInlineReplyAssetIds(ctx.db, prep.claim.chatId),
      assembleContext: speakerAssembleContext,
      canon: scopeCanon(canonAll, persist, target),
      historyMacroNames,
      // The per-turn user-macro RENDER registry (WAVE MU) — drives the BUILD section walk + the RECEIVE
      // AI_OUTPUT/REASONING macro pass. Absent ⇒ the pipeline's `globalMacroRegistry` default (byte-identical).
      macroRegistry: prep.macroRegistry,
      // The D50 `assembled_dynamic` PromptTransform op; null ⇒ byte-identical dynamic half.
      applyPromptTransforms: ctx.promptTransforms,
      connection,
      extraStopSequences: prep.extraStopSequences,
      kind: prep.kind,
      chatId: prep.claim.chatId,
      appendUserTurn: prep.appendUserTurn,
      appendUserTurnIsContinuationFallback: prep.appendUserTurnIsContinuationFallback,
      groupNudge: prep.groupNudge,
      // Set by the group round driver; absent falls back to the single-speaker pinned/merged default.
      shape: prep.shape,
      signal: streamCap.signal,
      tools: ctx.tools,
      attachedToolNames: prep.attachedToolNames ?? [],
      // R1 — the FOLDED state extraction: the gather's terminal tools ride the persisting turn ONLY (a
      // non-persisting draft has no committed slot to fold onto). Attached `auto`, never executed, never
      // recursed on; the calls come back on `result.terminalToolCalls` and go straight to the rpg flush.
      terminalTools: prep.terminalTools,
      // The M2 card wire knob (parity-plus §3.5) — a game turn's gather threads it; absent = every card stubs
      // (the pipeline owns the 0 default).
      cardKeepLastX: prep.cardKeepLastX,
      toolRecurseLimit: resolveToolRecurseLimit(prep.toolRecurseLimit),
      toolExecFrame: {
        runAsUserId: prep.runAsUserId,
        triggeredBy: prep.triggeredBy,
        attachReplyPictures: (pictures): void => {
          toolPictures.push(...pictures);
        },
        chatId: prep.claim.chatId,
        membership: prep.toolMembership ?? null,
        turnId,
        automationDepth: turnCascadeDepth(prep),
        signal: prep.signal,
      },
      onDelta: streamCap.guard((delta) => {
        deltaTail = deltaTail.then(() =>
          deps.emit({ type: "delta", chatId: prep.claim.chatId, turnId: announcedTurnId, slotSeq, delta: { ...delta, chatId: prep.claim.chatId } }),
        );
      }),
    } satisfies Parameters<typeof runTurnPipeline>[0];
    const firstPass = await runTurnPipeline(pipelineArgs);
    captureTurnOutcome(ctx, prep, firstPass);
    // RECOVER, do not discard. A reasoning turn whose
    // tool calls landed but whose prose did not is not a failed turn — it is a turn missing its second half,
    // and the half it HAS is the expensive one. `resolveTurnNarrative` re-runs it once for the narrative and
    // carries the state writes forward; on every other turn it returns `firstPass` untouched, having made no
    // wire call. TOTAL on purpose (no branch here): the recovery decision belongs to that module, and this
    // function is at its complexity ceiling.
    const result = await resolveTurnNarrative({
      chatId: prep.claim.chatId,
      pipelineArgs,
      first: firstPass,
      onRecoveryOutcome: (recovered): void => captureTurnOutcome(ctx, prep, recovered),
    });
    await deltaTail;
    const genFinishedAt = ctx.now();
    finished = { result, inlineReplyAssetIds: [], genFinishedAt };
    await emitCapabilityDropWarnings(deps.emit, prep.claim.chatId, result);
    await emitRegexNotices(deps, prep);
    await emitTrimmedNoSummary(deps, prep.claim.chatId, pre, result);
    // §6.7 — the model's own pictures become canon HERE: stored under the host, spliced into the body as
    // `![alt](asset:<id>)` spans, and handed to the commit as the ids it must link `inline-reply`. It runs
    // AHEAD of the prose-less refusal below because those spans ARE the body of a picture-only reply.
    const absorbed = await absorbInlineReplyImages(ctx, deps, prep, { result, toolPictures });
    finished = { result: absorbed.result, inlineReplyAssetIds: absorbed.assetIds, genFinishedAt };
    // VER-1b — refuse a prose-less generation BEFORE any canon write (see `assertGeneratedContent`). Placed
    // after the drop warnings on purpose: those name WHY the prose is missing (tools dropped, image dropped),
    // and everything below this line is about a reply that does not exist.
    assertGeneratedContent(absorbed.result, prep.claim.chatId, ctx.logger);
    // A display affordance only, distinct from turnCompleted (fires after persist below).
    if (result.reasoning !== null) {
      await deps.emit({ type: "reasoningStreamDone", chatId: prep.claim.chatId });
    }
    // Which WI entries fired this turn; empty pool means no emit (no lore fired is not an activation event).
    // Threads THIS turn's own cascade depth so a `worldInfoActivated`-triggered rule whose reaction turn
    // re-activates the same lore escalates toward the hard cap instead of self-chaining at a hardcoded 0
    // (the fact-resolver reads it off the event — there is no committed reply slot yet to read depth back from).
    if (result.worldInfoEntryIds.length > 0) {
      await deps.emit({
        type: "worldInfoActivated",
        chatId: prep.claim.chatId,
        entryIds: [...result.worldInfoEntryIds],
        automationDepth: turnCascadeDepth(prep),
      });
    }
    const view = await commitGeneration({
      observations,
      announcedTurnId,
      ctx,
      deps,
      prep,
      persist,
      target,
      result: absorbed.result,
      inlineReplyAssetIds: absorbed.assetIds,
      nextSeq: maxSeq + 1,
      genStartedAt,
      genFinishedAt,
    });
    // BEFORE the client-visible `turnCompleted` emit (w4-my-lane S1, option 1): the rpg register is
    // SYNCHRONOUS (`onTurnCompleted` enters the flush barrier before its first await), so firing it
    // first-thing-after-commit leaves no awaited work between the commit and the barrier entry — a scripted
    // re-send riding the bus can no longer gather in a window where the barrier is still empty.
    // §1.3 — thread the turn's OWN canon transcript (the story the state round reasons from) alongside the
    // resolved route + consent verdict. Projected from the canon already in scope (`canonAll` + this reply):
    // zero extra reads. The rpg consumer slices it to its configured window.
    // R1 — `terminalToolCalls` is the FOLD's channel: `null` = the folded tools never rode this turn (so the
    // consumer runs its own post-commit round), `[]` = they rode and the model recorded nothing (a quiet beat).
    // They are handed ONLY here — never persisted on the variant, never streamed, never member-visible.
    fireRpgTurnCompleted(
      ctx,
      { claim: prep.claim, view, turnId },
      {
        kind: prep.kind,
        // The connection the turn SENT: on a route whose request sets the window, it carries the turn's own.
        connection: result.request.connection,
        ask: result.request.ask,
        transcript: projectTurnRpgTranscript(canonAll, view, historyMacroNames),
        terminalToolCalls: result.terminalToolCalls,
        terminalToolsCollided: result.terminalToolsCollided,
        terminalToolsWithheld: result.terminalToolsWithheld,
        prose: turnProse(prep),
        // The round's cancellation inputs. `triggeredBy` is the OWNER it is scoped to (`cancelStateRounds` mirrors
        // `activeTurns.abort`'s owner-only rule); `signal` is this turn's own registration signal, which covers
        // ONLY the multi-speaker overlap window — the registration is released the moment this function returns,
        // so rpg composes its own controller on top (see `ChatRpgOps.cancelStateRounds` for the full timeline).
        triggeredBy: prep.triggeredBy,
        signal: prep.signal,
      },
    );
    await deps.emit({ type: "turnCompleted", chatId: prep.claim.chatId, turnId: announcedTurnId, intent, messageId: view.id });
    // Fans chatsChanged to every present human member's live channel (chat-list recency); fired once here for
    // the whole turn, not also on messageCommitted above (would triple-invalidate list keys).
    await ctx.emitChatChanged(prep.claim.chatId);

    // Fire-and-forget memory trigger, must not block the reply; skipped entirely when the host disabled
    // memory. Reads the same resolved host config recall does, so its tuning is honored too.
    const memoryConfig = prep.memoryConfig;
    if (memoryConfig?.mode !== "off") {
      trackSettledWork(
        ctx,
        prep.claim.chatId,
        withRequestSpan({ traces: ctx.traces, requestId: memoryRequestId(turnId) }, MEMORY_SPAN, { chatId: prep.claim.chatId, turnId }, async () => {
          try {
            await deps.generateMemory({
              chatId: prep.claim.chatId,
              funderUserId: prep.funderUserId,
              runAsUserId: prep.runAsUserId,
              config: memoryConfig,
              signal: ctx.backgroundSignal,
            });
          } catch (memErr) {
            // Must never surface to the caller, but must not be invisible — emit a machine-dispatchable warning code,
            // and the outer `.catch` logs the failure.
            // A failed WARNING emit must not mask `memErr` — the build failure rethrown below is what the span must
            // record. The emit's own failure is read as a value and logged, never re-thrown out of the fire-and-forget.
            const [warned] = await Promise.allSettled([deps.emit({ type: "warning", chatId: prep.claim.chatId, code: "memory_build_failed" })]);
            if (warned.status === "rejected") {
              getLog(ctx.logger).warn({ err: warned.reason, chatId: prep.claim.chatId }, "memory: build-failure warning emit also failed");
            }
            // Rethrow so the span marks itself ERROR. Still fire-and-forget to the caller.
            throw memErr;
          }
        }).catch((memErr: unknown) => getLog(ctx.logger).warn({ err: memErr, chatId: prep.claim.chatId }, "memory: post-turn build failed")),
      );
    }

    // Fire-and-forget MANAGED-COMPACTION trigger (the LINEAR memory tier), a sibling of the digest build above
    // and keyed off the SAME fit boundary. Runs only in `compaction.mode:"managed"`, off the hot path, and
    // never blocks/faults the reply.
    fireManagedCompaction(ctx, deps, prep, { turnId, result, canonAll });

    return committedOutcome([view]);
  } catch (err) {
    // a `deltaErr` that is `err` is owned by this catch (`captureTurnFault`,
    // the `turnAborted` emit, then `throw err` or `abortedOutcome`); a distinct one is logged by the `getLog(ctx.logger).warn`
    // in the handler. Ends if the `deltaErr !== err` warn is dropped.
    try {
      await deltaTail;
    } catch (deltaErr) {
      // If the delta append itself caused this catch, `err` already owns the failure. If generation failed
      // independently, preserve that primary error but keep the secondary durable-bus failure visible.
      //
      // A TYPE-SEAM BELT WITH NO REACHABLE PRODUCER TODAY, and that is recorded rather than tested:
      // `EngineDeps.emit` is typed `Promise<void>`, so a rejection is expressible — but the composed
      // production emitter cannot produce one. `entry/compose/services::emitChatEvent` awaits
      // `emitChatEventChecked`, whose `chatBus.emit` is TOTAL by construction (bus.ts FLAG[emit-is-total])
      // and whose fan is a synchronous `EventEmitter.emit` into `on()`-buffered subscribers
      // (`transport/trpc/chat-events-bus::publishChatEvent` → `bus-channel::publish`); the one callback-style
      // listener isolates its own throw. A dropped durable append therefore RESOLVES here by design (D342):
      // canon already committed, and the publication still fans a dropped terminal live so no device hangs.
      // The belt stays because the SEAM's type permits what bus.ts's invariant currently forbids; a test that
      // injected a rejecting emitter was deleted for pinning a shape no caller can reach.
      if (deltaErr !== err) {
        getLog(ctx.logger).warn({ err: deltaErr, chatId: prep.claim.chatId }, "chat: delta drain also failed while aborting turn");
      }
    }
    // An abort is a lifecycle OUTCOME, not an exception (owner ruling, lock-the-extensible-shape): the
    // return-based `abortedOutcome` shape was designed (result.ts) and the plumbing above (round → verb
    // `TurnOutcome.aborted/abortReason`) already propagates it. The `turnAborted` bus emission STAYS on
    // every abort path (it is how the UI learns — the client is bus-driven, never reads this return).
    //
    // CLASSIFICATION BOUNDARY — which reasons RETURN vs THROW:
    //   • "user"  (caller cancel via `prep.signal`)      → RETURN abortedOutcome — a clean, expected outcome.
    //   • "stale" (the heartbeat's lock-loss abort)      → RETURN abortedOutcome — from THIS body's view it is
    //       an abort; the LOUD surface is preserved OUTSIDE this catch: `runInLockWithHeartbeat` rejects the
    //       Promise.race with `ChatOperationError(aborted)` and that rejection wins (settles first), so callers
    //       still see a hard throw. This branch only settles the abandoned body cleanly (no unhandled reject).
    //   • "error" (provider/DB fault — signal NOT aborted) → THROW: a real failure must stay a failure.
    // A stream stopped at the text cap surfaces its named refusal, not the provider's abort error.
    return await settleAbortedTurn({
      ctx,
      deps,
      prep,
      persist,
      target,
      observations,
      announcedTurnId,
      turnId,
      abortDepth,
      failure: streamCap.failure(err),
      window: generating,
      finished,
      stopped: err instanceof StoppedTurn ? err : null,
    });
  }
}

/** The heartbeat fires at TTL/3, not TTL/2: TTL/3 survives ONE dropped/slow refresh (a missed tick still
 *  leaves ~TTL/3 of slack before `expiresAt`, so the lock stays un-stealable), where TTL/2 leaves zero
 *  margin if a single refresh runs late. */
const LOCK_HEARTBEAT_DIVISOR = 3;

/** Runs the turn body in-lock while a heartbeat extends the lock's TTL, so a turn that outruns the TTL is
 *  NOT stealable mid-stream (the exact double-canon-write race the lock exists to prevent).
 *
 *  Fail-closed on a lost lock: {@link refreshLock} returns `false` when this holder no longer owns the row
 *  (stolen via the stale-steal in {@link tryAcquireLock}, or the row went), and a thrown refresh is a DB
 *  fault — either way the turn's canon claim is void. The engine's ONLY stop mechanism is the AbortSignal
 *  the provider stream already honors, so the heartbeat aborts an internal controller (composed onto
 *  `prep.signal`) to HALT the in-flight generation before it can `commitGeneration`, then rejects the run
 *  with `aborted` (the "stale" arm the code documents). `aborted` — NOT `locked` — so it propagates loudly
 *  (`driveRound` only yields gracefully on the pre-acquire `locked`); a lost lock mid-turn is a hard fault. */
async function runInLockWithHeartbeat(ctx: EngineContext, deps: OwnedEngineDeps, prep: TurnPrep): Promise<TurnOutcome> {
  const heartbeatController = new AbortController();
  const composedSignal = AbortSignal.any([prep.signal, heartbeatController.signal]);
  let lockLost = false;
  const { promise: lockLostBarrier, reject: rejectLockLost } = Promise.withResolvers<never>();
  const tick = async (): Promise<void> => {
    try {
      if (await refreshLock(ctx.db, prep.claim.chatId, deps.holder, ctx.now() + deps.lockTtlMs)) {
        return;
      }
    } catch (err) {
      getLog(ctx.logger).error({ err, chatId: prep.claim.chatId, holder: deps.holder }, "chat: turn-lock refresh FAILED (db fault) — aborting the turn");
    }
    if (lockLost) {
      return;
    }
    lockLost = true;
    getLog(ctx.logger).error(
      { chatId: prep.claim.chatId, holder: deps.holder },
      "chat: turn-lock LOST mid-turn (stolen/gone) — aborting the turn to stop the canon-write race",
    );
    // Abort with the sentinel so the abandoned turn body labels its `turnAborted` bus event "stale" (not the
    // caller-cancel "user"); the race rejection below is the loud, caller-facing surface.
    heartbeatController.abort(new StaleLockAbort());
    rejectLockLost(new ChatOperationError(CHAT_OP_CODES.aborted, "turn-lock lost mid-turn (stolen or gone)"));
  };
  const cancelBeat = ctx.timers.interval(
    (): void => {
      trackSettledWork(
        ctx,
        prep.claim.chatId,
        tick().catch((err: unknown): void => {
          getLog(ctx.logger).error({ err, chatId: prep.claim.chatId, holder: deps.holder }, "chat: turn-lock heartbeat FAILED — aborting the turn");
          heartbeatController.abort(new StaleLockAbort());
          rejectLockLost(err);
        }),
      );
    },
    Math.floor(deps.lockTtlMs / LOCK_HEARTBEAT_DIVISOR),
  );
  // THE RELEASE IS BOUND TO THE BODY, NOT TO THE CALLER. Releasing the lock while the turn body is
  // still live hands the next holder a room a zombie can still write to — the exact canon race the lock
  // exists to prevent — so the release rides the body's settlement on EVERY path. It is deliberately NOT in
  // a `finally` around the race: when the barrier wins, the caller must still get its loud `aborted` at once
  // rather than waiting behind a body that may be ignoring its abort (a wedged provider stream would
  // otherwise hold the request open for as long as it wedges).
  const releasedBody = executeTurn(ctx, deps, { ...prep, signal: composedSignal }).then(
    async (outcome): Promise<TurnOutcome> => {
      await releaseLock(ctx.db, prep.claim.chatId, deps.holder);
      return outcome;
    },
    async (err: unknown): Promise<never> => {
      await releaseLock(ctx.db, prep.claim.chatId, deps.holder);
      throw err;
    },
  );
  try {
    return await Promise.race([releasedBody, lockLostBarrier]);
  } finally {
    cancelBeat();
    // this is the SAME promise the `await Promise.race` above returns, so a body rejection that wins is thrown to the caller; when the barrier wins, the caller gets `aborted` and the lock loss was already logged by `tick` (`getLog(ctx.logger).error`). Ends if the release moves off this promise.
    trackSettledWork(
      ctx,
      prep.claim.chatId,
      releasedBody.catch((): undefined => undefined).then(() => undefined),
    );
  }
}

/** The delta sink for a non-persisting generation with no streaming consumer — chunks are dropped (the
 *  reduced text is the whole product). Callers that stream (impersonateStream → the composer) pass their own. */
function dropDelta(): void {
  // intentionally empty — no consumer for this generation's text deltas.
}

/** The NON-PERSISTING generation ({@link TurnEngine.generateText}): assemble → shape → generate, streaming the
 *  text to `onText`. It pays the SAME consent + budget belts a real turn does (a generation spends the host's
 *  box, persisted or not) but takes NO lock, writes NO canon, and emits NO bus event. `onText`, when supplied,
 *  receives each TEXT delta AS IT ARRIVES off `runTurnPipeline`'s stream (reasoning deltas are not surfaced) —
 *  so a caller can stream the generation into the composer progressively; absent ⇒ deltas dropped. Backs the
 *  composer-fill flows (guided impersonate drafts the user's next line INTO the composer for review). Reads the
 *  FULL canon as context (a `new-slot` at the tail — impersonate's shape). An abort mid-generation is a clean
 *  outcome (the call resolves); a provider/DB fault still throws. */
async function generateTextUnpersisted(
  ctx: EngineContext,
  assembly: ChatAssemblyOps,
  prep: TurnPrep,
  onText: (text: string) => void = dropDelta,
): Promise<void> {
  const connection = prep.connection;

  const canonAll = await loadCanonHistory(ctx.db, prep.claim.chatId);
  const historyMacroNames: HistoryMacroNames = buildIdentityNameContext(await loadChatIdentityProducer(ctx.ownerReads, { messages: canonAll }));
  const turnId = ctx.newChatTurnId();
  const observations = createGenerationObservationSession(ctx, { chatId: prep.claim.chatId, turnId, sourceMessageId: null, sourceVariantId: null });
  try {
    await runTurnPipeline({
      assembly,
      logger: ctx.logger,
      onObservedResult: observations.onObservedResult,
      passageCounter: ctx.passageCounter,
      onFitNotice: (code) => getLog(ctx.logger).warn({ chatId: prep.claim.chatId, code }, "Unpersisted generation history fit"),
      runChatTurn: ctx.runChatTurn,
      wordedIntent: ctx.wordedIntent,
      attachmentQuality: prep.attachmentQuality,
      now: ctx.now,
      random: ctx.prng,
      openRegexPass: ctx.openRegexPass,
      resolveImageUrl: (ref) => ctx.resolveImageUrl({ chatId: prep.claim.chatId, ref, quality: prep.attachmentQuality, signal: prep.signal }),
      loadContentSignatures: (): Promise<ReadonlyMap<MessageId, ContentSignatures>> => loadCanonContentSignatures(ctx.db, prep.claim.chatId),
      // §8.8: the `conversation` carry source, LAZY — the pipeline calls it only on that rung.
      loadReasoningParts: (): Promise<ReadonlyMap<MessageId, readonly ChatReasoningPart[]>> => loadCanonReasoningParts(ctx.db, prep.claim.chatId),
      loadProviderItems: (): Promise<ReadonlyMap<MessageId, readonly ProviderExecutedItem[]>> => loadCanonProviderItems(ctx.db, prep.claim.chatId),
      loadCues: (): Promise<ReadonlyMap<MessageId, DeliveredCue>> => loadCanonCues(ctx.db, prep.claim.chatId),
      // §6.7: the inline-reply origin set the CONVERT seam's media fence reads, LAZY and chat-scoped — the
      // pipeline asks only when an assistant row actually carries an `asset:` span.
      loadInlineReplyAssetIds: (): Promise<ReadonlyMap<MessageId, ReadonlySet<AssetId>>> => loadInlineReplyAssetIds(ctx.db, prep.claim.chatId),
      assembleContext: prep.assembleContext,
      canon: canonAll,
      historyMacroNames,
      macroRegistry: prep.macroRegistry,
      applyPromptTransforms: ctx.promptTransforms,
      connection,
      extraStopSequences: prep.extraStopSequences,
      kind: prep.kind,
      chatId: prep.claim.chatId,
      appendUserTurn: prep.appendUserTurn,
      appendUserTurnIsContinuationFallback: prep.appendUserTurnIsContinuationFallback,
      groupNudge: prep.groupNudge,
      shape: prep.shape,
      signal: prep.signal,
      tools: ctx.tools,
      attachedToolNames: prep.attachedToolNames ?? [],
      cardKeepLastX: prep.cardKeepLastX,
      toolRecurseLimit: resolveToolRecurseLimit(prep.toolRecurseLimit),
      toolExecFrame: {
        runAsUserId: prep.runAsUserId,
        triggeredBy: prep.triggeredBy,
        // A non-persisting generation writes no reply, so it has no sink; a tool that makes a picture reads this before it spends.
        attachReplyPictures: null,
        chatId: prep.claim.chatId,
        membership: prep.toolMembership ?? null,
        turnId,
        automationDepth: turnCascadeDepth(prep),
        signal: prep.signal,
      },
      // Surface each TEXT delta to the caller AS IT ARRIVES (reasoning deltas aren't composer-bound); a caller
      // with no stream consumer passed `dropDelta`, so this is a no-op there.
      onDelta: (delta) => {
        if (delta.kind === "text") {
          onText(delta.text);
        }
      },
    });
  } catch (err) {
    // An abort (caller-cancel) is a clean outcome — what streamed already reached `onText`. A real provider/DB fault throws.
    // No lock/canon/bus to unwind (this path took none), so nothing to emit on the way out.
    if (abortReasonFor(err, prep.signal) === "error") {
      throw err;
    }
  }
}

/** Builds the per-turn engine. `runTurn` acquires the per-chat lock (refusing `locked` if a turn is in
 *  flight), runs the lifecycle in-lock under a TTL heartbeat, and always releases it. A `prep.lockFree`
 *  turn skips the lock (and the heartbeat) entirely so it runs concurrent with a locked send.
 *  `generateText` is the non-persisting, lock-free, bus-silent sibling (composer-fill). */
export function createTurnEngine<const Context extends EngineContext>(ctx: EngineContextInput<Context>, deps: TurnEngineDeps): TurnEngine {
  // Single-flight is graph-local; unchanged coverage remains the core's durable compactedAtSeq judgment.
  const owned: OwnedEngineDeps = { ...deps, compactionInFlight: new Set<ChatId>() };
  const runTurn = async (prep: TurnPrep): Promise<TurnOutcome> => {
    if (prep.lockFree === true) {
      return await executeTurn(ctx, owned, prep);
    }
    const now = ctx.now();
    const acquired = await tryAcquireLock(ctx.db, {
      chatId: prep.claim.chatId,
      holder: deps.holder,
      now,
      expiresAt: now + deps.lockTtlMs,
    }).catch(async (err: unknown) => {
      await closePreStartRefusal(deps, prep);
      throw err;
    });
    if (!acquired) {
      // The loudest pre-start refusal there is: a swipe/continue/send refused here NEVER reaches `executeTurn`,
      // so the caller's accepted slot has no other closer (the measured amplifier in the ghost-slot diagnosis —
      // the old variant held for the whole of the OTHER turn).
      await closePreStartRefusal(deps, prep);
      throw new ChatOperationError(CHAT_OP_CODES.locked, "a turn is already in flight for this chat");
    }
    return await runInLockWithHeartbeat(ctx, owned, prep);
  };
  return { runTurn, generateText: (prep, onText) => generateTextUnpersisted(ctx, deps.assembly, prep, onText) };
}

/** Runner warnings that stay on the wire-outcome record and the log and raise no room notice. */
const RECORD_ONLY_WARNING_CODES = [
  WARNING_CODE.declaredOverridesMeasured,
  WARNING_CODE.unmodelledWireField,
  WARNING_CODE.requestFieldDropped,
  WARNING_CODE.servingTagUnknown,
] as const;
type RecordOnlyWarningCode = (typeof RECORD_ONLY_WARNING_CODES)[number];
type NoticeWarning = Exclude<ResolvedWarning, { readonly code: RecordOnlyWarningCode }>;

function raisesNotice(warning: ResolvedWarning): warning is NoticeWarning {
  return !RECORD_ONLY_WARNING_CODES.some((code) => code === warning.code);
}

/** The warning each dropped attachment kind raises, in the order a turn emits them. */
const MEDIA_DROPPED_CODE = {
  image: "image_dropped",
  video: "video_dropped",
  audio: "audio_dropped",
  file: "file_dropped",
} as const satisfies Readonly<Record<HistoryMediaKind, PlainChatWarningCode>>;
const HISTORY_MEDIA_KINDS = Object.keys(MEDIA_DROPPED_CODE) as readonly HistoryMediaKind[];
/** The runner warnings that say the chosen route withheld an attachment kind. */
type RouteWithheldWarningCode =
  | typeof WARNING_CODE.imageWithheld
  | typeof WARNING_CODE.videoWithheld
  | typeof WARNING_CODE.audioWithheld
  | typeof WARNING_CODE.fileWithheld;
/** The room notice each attachment kind the chosen route withheld raises: the pipeline's own drop notice. */
const ROUTE_WITHHELD_CODE = {
  [WARNING_CODE.imageWithheld]: MEDIA_DROPPED_CODE.image,
  [WARNING_CODE.videoWithheld]: MEDIA_DROPPED_CODE.video,
  [WARNING_CODE.audioWithheld]: MEDIA_DROPPED_CODE.audio,
  [WARNING_CODE.fileWithheld]: MEDIA_DROPPED_CODE.file,
} as const satisfies Readonly<Record<RouteWithheldWarningCode, PlainChatWarningCode>>;

/** Emit the domain `warning` events for the capability drops the pipeline flagged this turn (image parts,
 *  tools) PLUS the INFRA-originated runner warnings it carried up (resolve/wire drops the
 *  runners raised, narrowed to chat's vocabulary at the compose bridge — D41's read end). Extracted so the
 *  generation lifecycle stays under the cognitive-complexity cap. */
async function emitCapabilityDropWarnings(
  emit: (event: DurableChatBusEvent) => Promise<void>,
  chatId: ChatId,
  result: {
    readonly droppedKinds: ReadonlySet<DroppedAttachment>;
    readonly toolsUnsupported: boolean;
    readonly guidedPlacedAsInjection: boolean;
    readonly runnerWarnings: readonly ResolvedWarning[];
    readonly runnerEvents: readonly ChatRunnerEvent[];
  },
): Promise<void> {
  for (const kind of HISTORY_MEDIA_KINDS) {
    if (result.droppedKinds.has(kind)) {
      await emit({ type: "warning", chatId, code: MEDIA_DROPPED_CODE[kind] });
    }
  }
  if (result.droppedKinds.has("oversize")) {
    await emit({ type: "warning", chatId, code: "attachment_too_large" });
  }
  if (result.toolsUnsupported) {
    await emit({ type: "warning", chatId, code: "tools_unsupported" });
  }
  // §10 addendum / F8: the system-placement steer fell back to a depth-0 injection (no marker) — landed,
  // not lost, and said so loudly (D41).
  if (result.guidedPlacedAsInjection) {
    await emit({ type: "warning", chatId, code: "guided_placed_as_injection" });
  }
  // The runner's own verdicts: a refusal, a billed-model change, a denied tool. Not capability drops like the four
  // above — nothing of ours was dropped — but the same obligation: a refusal that surfaces as a blank reply, or a
  // reply another model wrote, with no word said is exactly the silent degrade D41 exists to forbid.
  await Promise.all(runnerEventNotices(result.runnerEvents).map((code) => emit({ type: "warning", chatId, code })));
  // The infra runners' own drops (D41 read end). Deduped upstream; independent of each other, so they fan
  // concurrently — all awaited here, which is what keeps them BEFORE the turn's terminal bus event. TOTAL:
  // the translation answers for every infra code, so nothing is filtered out here.
  // `declared_overrides_measured` is NOT a turn-stream notice by ruling (inference program §5.3a): it renders
  // as a badge on the connection row, and the user asked for the override — filtered BEFORE the fold.
  // `unmodelled_wire_field` and `request_field_dropped` are witnesses for the wire-outcome record and the log, not
  // something the person can act on (a vendor sent a key we do not read, or a route has no channel for a field the
  // request stated, and the turn went on), so they are filtered the same way.
  // An attachment drop the pipeline already raised for this kind is not raised twice when the chosen route's fit
  // withheld another of the same kind.
  const raised = new Set<string>(HISTORY_MEDIA_KINDS.filter((kind) => result.droppedKinds.has(kind)).map((kind) => MEDIA_DROPPED_CODE[kind]));
  await Promise.all(
    result.runnerWarnings
      .filter(raisesNotice)
      .map(toChatWarning)
      .filter((warning) => !raised.has(warning.code))
      .map((warning) => emit({ type: "warning", chatId, ...warning })),
  );
}

/** The room notices a turn's runner events raise, one per code however many depths repeat it. Only the kinds that
 *  change what the person should do raise one; the runner's diagnostics reach the wire-outcome record, and the live
 *  status of the pending row (`watchProviderWait`), but raise no notice. The
 *  provider's own strings (refusal category and explanation, model and tool names) stay on that record: a `warning`
 *  bus member carries only closed codes. TOTAL by `assertNever`, so a new `ChatEvent` kind fails `tsc` here until it
 *  is ruled user-facing or diagnostic. */
function runnerEventNotices(events: readonly ChatRunnerEvent[]): PlainChatWarningCode[] {
  const codes = new Set<PlainChatWarningCode>();
  for (const event of events) {
    switch (event.kind) {
      case "refusal":
        codes.add(event.retried ? "provider_refused_fallback" : "provider_refused");
        break;
      case "model_downgrade":
        codes.add("model_downgraded");
        break;
      case "permission_leak":
        codes.add("tool_permission_denied");
        break;
      // A rejected limit on a turn that finished is the account at its plan limit; an allowed or warning status is the
      // diagnostic the pending row's wait already shows.
      case "rate_limit":
        if (event.status === "rejected") {
          codes.add("rate_limit_rejected");
        }
        break;
      case "compaction":
      case "api_retry":
      case "status":
      case "auth_status":
        break;
      default:
        assertNeverRunnerEvent(event);
    }
  }
  // A fallback model is why another model billed, so its notice already says what the downgrade notice would.
  if (codes.has("provider_refused_fallback")) {
    codes.delete("model_downgraded");
  }
  return [...codes];
}

function assertNeverRunnerEvent(event: never): never {
  throw new Error(`runnerEventNotices: unhandled runner event ${JSON.stringify(event)}`);
}

/** The infra→chat warning translation (D41 no-silent-degrade, the READ end). Chat OWNS its bus vocabulary, so
 *  a foreign `WARNING_CODE` member is translated HERE, in the domain — the mirror of the IMAGE role's hop
 *  (`entry/compose/imagery.ts` narrows infra→`ImageryWarning`; `verbs/generate-image.ts` re-maps
 *  →`ChatWarningCode`). A code spelled identically in both tuples is a MATCH, never a re-spell.
 *
 *  TOTAL over the infra union by construction: the `assertNever` tail means a NEW `WARNING_CODE` member fails
 *  `tsc` here until someone rules on it, so a runner drop can never go silently un-surfaced again — the exact
 *  failure this seam was built to end (the runners produced these for months and nothing read them).
 *
 *  TOTAL IN ITS RETURN TOO (owner ruling). A `null` return — a "declared not-yet-surfaced" arm
 *  that `emitCapabilityDropWarnings` filters out — would let a user believe a
 *  requested knob / reasoning budget / tool result applied when the provider ignored or clamped it.
 *  The owner ruled SURFACE: they ride ONE `settings_adjusted` code carrying the drop's structured detail, which
 *  the client re-voices per class. No `null` arm survives, and no `default: return null` may replace this list
 *  — listing every code one by one is what keeps the `assertNever` honest. A value whose control no offered
 *  route's model takes never reaches the funnel (`statedOnConnection`, D68), so no warning here names a control the user
 *  cannot see. */
function toChatWarning(warning: NoticeWarning): ChatWarning {
  const code = warning.code;
  switch (code) {
    case WARNING_CODE.customParametersIgnored:
      return { code: WARNING_CODE.customParametersIgnored };
    // Not producible on the chat-turn path (it is the IMAGE runner's belt, which reaches the bus through
    // `verbs/generate-image.ts`) — mapped rather than carried because the two vocabularies agree on it.
    case WARNING_CODE.imageEditDropped:
      return { code: WARNING_CODE.imageEditDropped };
    case WARNING_CODE.imageCountDropped:
      return { code: WARNING_CODE.imageCountDropped };
    case WARNING_CODE.imageSizeDropped:
      return { code: WARNING_CODE.imageSizeDropped };
    case WARNING_CODE.imageFeatureDropped:
      return { code: "image_feature_dropped" };
    // The SDK refused a TOOL (an unknown provider-defined tool, or `strict` on a provider with no strict
    // mode): the turn ran tool-less, which is exactly what the existing chat code already means.
    case WARNING_CODE.sdkUnsupportedTool:
      return { code: "tools_unsupported" };
    case WARNING_CODE.backgroundTaskDegraded:
      return { code: WARNING_CODE.backgroundTaskDegraded };
    case WARNING_CODE.ownServerFeaturesIgnored:
      return { code: "own_server_features_ignored", features: [...warning.features] };
    case WARNING_CODE.serviceTierPricedStandard:
      return { code: WARNING_CODE.serviceTierPricedStandard };
    // An attachment the chosen route had no part for: the same notice the pipeline's own drop raises.
    case WARNING_CODE.imageWithheld:
    case WARNING_CODE.videoWithheld:
    case WARNING_CODE.audioWithheld:
    case WARNING_CODE.fileWithheld:
      return { code: ROUTE_WITHHELD_CODE[code] };
    case WARNING_CODE.priorReplyMediaWithheld:
      return { code: "prior_reply_media_dropped" };
    case WARNING_CODE.documentNeedsKey:
      return { code: WARNING_CODE.documentNeedsKey };
    case WARNING_CODE.samplingKnobDropped:
    case WARNING_CODE.samplingKnobConflict:
    case WARNING_CODE.effortDropped:
    case WARNING_CODE.effortClamped:
    case WARNING_CODE.adaptiveBudgetDropped:
    case WARNING_CODE.displayDropped:
    case WARNING_CODE.verbosityDropped:
    case WARNING_CODE.reasoningModeDropped:
    case WARNING_CODE.dynamicContextDemoted:
    case WARNING_CODE.reasoningMandatoryClamp:
    case WARNING_CODE.reasoningBudgetClamped:
    case WARNING_CODE.effortMayFillOutputCap:
    case WARNING_CODE.contextWindowClamped:
    case WARNING_CODE.toolResultErrorDropped:
    case WARNING_CODE.reasoningDroppedForPrefill:
    case WARNING_CODE.prefillReasoningDropped:
    case WARNING_CODE.prefillSuppressedByTools:
    case WARNING_CODE.tailPrefillSuppressedByTools:
    case WARNING_CODE.prefillContinuationLost:
    case WARNING_CODE.toolChoiceDowngraded:
    case WARNING_CODE.toolsWithheldByRoute:
    case WARNING_CODE.carryReasoningDowngraded:
    case WARNING_CODE.cacheControlAdjusted:
    case WARNING_CODE.toolCallCutByOutputCap:
    case WARNING_CODE.rowReattachSkipped:
    case WARNING_CODE.historyReshapedForRoleFloor:
      // `adjustment: code` IS the MATCH: `PROVIDER_ADJUSTMENT_KINDS` is built from these `WARNING_CODE` members,
      // so a code dropped from that tuple fails `tsc` right here.
      return settingsAdjustedOf(code, warning);
    // The SDK's own second gate (#A3), setting half: the provider refused a knob AFTER our funnel resolved
    // it. The ONE pair of arms where the two spellings deliberately differ — the infra code records WHO
    // dropped it (the SDK's gate, not our capability fold), while the user sentence is identical to the
    // funnel's own drop, so it carries the chat vocabulary's existing class with `knob` riding through.
    case WARNING_CODE.sdkUnsupportedSetting:
      return { adjustment: "sampling_knob_dropped", code: "settings_adjusted", knob: warning.knob };
    // The value rode at the server's range end: the room names the knob and the number that rode.
    case WARNING_CODE.samplingKnobClamped:
      return settingsAdjustedOf(code, warning);
    // The compatibility half: the provider SUBSTITUTED a value rather than dropping one, which is a
    // different sentence ("it ran, but not as asked") and therefore its own chat kind.
    case WARNING_CODE.sdkCompatibility:
      return { adjustment: "provider_compatibility_mode", code: "settings_adjusted", knob: warning.knob };
    // The route `auto` would have sent the pinned turn on rides through as the enum the client names it by.
    case WARNING_CODE.pinnedRouteFellBack:
      return settingsAdjustedOf(code, warning);
    default:
      return assertNeverWarningCode(code);
  }
}

function assertNeverWarningCode(code: never): never {
  throw new Error(`toChatWarning: unhandled infra WarningCode ${JSON.stringify(code)}`);
}
