// domain/chat/substrate/stats-delta — the StatsDelta builders (chat's; the apply is the injected
// `ctx.applyStatsDelta`, pushed into the same `db.batch` as the canon write so rollups stay fresh with
// no rebuild).
//
// The drift gate: a builder computes the CHANGE its write makes. The same `@orb/kit/stats-tally`
// primitives run here AND in `reconcileStats`, so the live delta can never drift from a rebuild.
//
// Retained owner/voice attribution is projected by retainedCanonDeltas; funding remains the frozen host.

import type { MessageView, TokenProvenance, VariantMetadata } from "@orb/contracts/chat";
import { legacyNotionalCostSamples, VARIANT_METADATA_REASONING_MS_KEY } from "@orb/contracts/chat";
import type { GenerationUsageLeg } from "@orb/contracts/inference";
import { modelIdSchema, providerIdSchema } from "@orb/contracts/inference";
import type { RetainedChatRekeys, StatsDelta } from "@orb/contracts/stats";
import { variantUsageLegDelta } from "@orb/contracts/stats";
import type { messageVariants } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import type { CharacterId, UserId } from "@orb/kit/ids";
import type { MessageRole } from "@orb/kit/message-role";
import { MESSAGE_TALLY_FIELDS, modelKey, statsBucketStart, wordCount } from "@orb/kit/stats-tally";
import type { ChatAccountingContext } from "../contract/accounting-context.ts";

/** Append a canonical delta sequence without widening the injected single-delta write boundary. When the sequence
 *  retracts turns or swipes on net, the extrema of the owners and voices it lowers are re-derived from canon after
 *  the deltas: a retraction carries no activity time, and a MAX merge cannot lower one a removed turn set. The
 *  caller pushes its canon write before this call, so the re-derivation reads canon after the change. */
export function appendStatsDeltas(
  ctx: Pick<ChatAccountingContext, "db" | "applyStatsDelta" | "settleRetainedChatRebase">,
  statements: BatchStmt[],
  deltas: readonly StatsDelta[],
): void {
  for (const delta of deltas) {
    ctx.applyStatsDelta(statements, ctx.db, delta);
  }
  const retracted = retractedScope(deltas);
  if (retracted.ownerIds.length > 0 || retracted.characterIds.length > 0) {
    ctx.settleRetainedChatRebase(statements, ctx.db, retracted);
  }
}

// A selection swap or a re-voice moves a contribution between grains and nets to zero where it lands; only a grain
// left with fewer turns or swipes can lose the turn that set its extremum.
function retractedScope(deltas: readonly StatsDelta[]): { readonly ownerIds: UserId[]; readonly characterIds: CharacterId[] } {
  const owners = new Map<UserId, number>();
  const voices = new Map<CharacterId, number>();
  for (const delta of deltas) {
    const turns = (delta.userTurns ?? 0) + (delta.assistantTurns ?? 0) + (delta.systemTurns ?? 0) + (delta.swipes ?? 0);
    owners.set(delta.ownerId, (owners.get(delta.ownerId) ?? 0) + turns);
    if (delta.characterId !== null) {
      voices.set(delta.characterId, (voices.get(delta.characterId) ?? 0) + turns);
    }
  }
  const lowered = <K>(net: Map<K, number>): K[] => [...net].flatMap(([key, value]) => (value < 0 ? [key] : []));
  return { ownerIds: lowered(owners), characterIds: lowered(voices) };
}

/** Funding/actor labels on a builder template never choose the retained-data accounting cohort. */
export function retainedCanonDeltas(
  scope: Pick<Awaited<ReturnType<ChatAccountingContext["resolveRetainedChatAccountingScope"]>>, "ownerIds" | "characterOwnerId">,
  deltas: readonly StatsDelta[],
): StatsDelta[] {
  return scope.ownerIds.flatMap((ownerId) =>
    deltas.map((delta) => ({
      ...delta,
      ownerId,
      // Retained cohort accounting assigns the character grain only to its actual DB-derived owner; this is not room authorization. Ends if the comparison admits caller operations or the character-grain contract changes.
      characterId: ownerId === scope.characterOwnerId ? delta.characterId : null,
    })),
  );
}

/** Slot attribution and stored variant economics for the selected-canon contribution. The variant is the stored row as
 *  a query returns it, sidecar unparsed: the column's type asserts a shape that no read checks. */
export function canonRowOf(
  slot: Pick<MessageView, "characterId" | "role" | "createdAt">,
  variant: typeof messageVariants.$inferSelect | null,
  variantCount: number,
): Parameters<typeof canonMessageDelta>[0]["row"] {
  if (variant === null) {
    // Rebuild LEFT JOINs the selected variant: a retained slot still counts when its pointer has no row.
    return {
      characterId: slot.characterId,
      role: slot.role,
      createdAt: slot.createdAt,
      content: null,
      tokensIn: null,
      tokensOut: null,
      tokenProvenance: "unrecorded",
      costUsd: null,
      costProvenance: "unrecorded",
      cacheReadTokens: null,
      cacheWriteTokens: null,
      contextWindow: null,
      genStartedAt: null,
      genFinishedAt: null,
      model: null,
      provider: null,
      reasoning: null,
      metadata: null,
      selectedIdx: null,
      variantCount,
    };
  }
  return {
    characterId: slot.characterId,
    role: slot.role,
    createdAt: slot.createdAt,
    content: variant.content,
    tokensIn: variant.tokensIn,
    tokensOut: variant.tokensOut,
    tokenProvenance: variant.tokenProvenance,
    costUsd: variant.costUsd,
    costProvenance: variant.costProvenance,
    cacheReadTokens: variant.cacheReadTokens,
    cacheWriteTokens: variant.cacheWriteTokens,
    contextWindow: variant.contextWindow,
    genStartedAt: variant.genStartedAt,
    genFinishedAt: variant.genFinishedAt,
    model: variant.model,
    provider: variant.provider,
    reasoning: variant.reasoning,
    metadata: variant.metadata,
    selectedIdx: variant.idx,
    variantCount,
  };
}

/** The copied room moves contributions, never executions: pending paid facts retain their original home. */
export function appendRetainedChatRebaseDeltas(
  ctx: ChatAccountingContext,
  statements: BatchStmt[],
  snapshot: NonNullable<Awaited<ReturnType<ChatAccountingContext["resolveRetainedChatRebase"]>>>,
  rekeys: RetainedChatRekeys,
): void {
  for (const ownerId of snapshot.beforeOwnerIds.filter((id) => !snapshot.afterOwnerIds.includes(id))) {
    appendRebasedCanon(ctx, statements, { snapshot, rekeys, ownerId, sign: -1, characterOnly: false });
    ctx.applyStatsDelta(statements, ctx.db, {
      ownerId,
      characterId: null,
      model: null,
      provider: null,
      bucketStart: statsBucketStart(snapshot.chat.createdAt),
      now: ctx.now(),
      chats: -1,
      chatsCreated: -1,
      forkedChats: snapshot.chat.parentChatId === null ? 0 : -1,
    });
  }
  for (const ownerId of snapshot.afterOwnerIds.filter((id) => !snapshot.beforeOwnerIds.includes(id))) {
    appendRebasedCanon(ctx, statements, { snapshot, rekeys, ownerId, sign: 1, characterOnly: false });
    ctx.applyStatsDelta(statements, ctx.db, {
      ownerId,
      characterId: null,
      model: null,
      provider: null,
      bucketStart: statsBucketStart(snapshot.chat.createdAt),
      now: ctx.now(),
      chats: 1,
      chatsCreated: 1,
      forkedChats: snapshot.chat.parentChatId === null ? 0 : 1,
    });
  }
  for (const ownerId of new Set(snapshot.characterOwners.values())) {
    appendRebasedCanon(ctx, statements, { snapshot, rekeys, ownerId, sign: -1, characterOnly: true });
    appendRebasedCanon(ctx, statements, { snapshot, rekeys, ownerId, sign: 1, characterOnly: true });
  }
  appendRebasedSeatCensus(ctx, statements, snapshot);
}

function appendRebasedSeatCensus(
  ctx: ChatAccountingContext,
  statements: BatchStmt[],
  snapshot: NonNullable<Awaited<ReturnType<ChatAccountingContext["resolveRetainedChatRebase"]>>>,
): void {
  for (const [ids, other, sign] of [
    [snapshot.beforeSeatIds, snapshot.afterSeatIds, -1],
    [snapshot.afterSeatIds, snapshot.beforeSeatIds, 1],
  ] as const) {
    for (const characterId of ids.filter((id) => !other.includes(id))) {
      const ownerId = snapshot.characterOwners.get(characterId);
      // D167 retained character census attribution, not a membership gate; ends if this lookup admits an operation.
      if (ownerId !== undefined) {
        ctx.applyCharacterStatsDelta(statements, ctx.db, {
          ownerId,
          characterId,
          model: null,
          provider: null,
          bucketStart: statsBucketStart(snapshot.chat.createdAt),
          now: ctx.now(),
          characterChats: sign,
          characterForkedChats: snapshot.chat.parentChatId === null ? 0 : sign,
        });
        // The owner's character count follows the seat too: the copy counts once it is seated, and the original
        // stops counting when this was its only seat in a started room.
        ctx.shiftCharacterCensus(statements, ctx.db, { ownerId, characterId, chatId: snapshot.chat.id, direction: sign });
      }
    }
  }
}

function appendRebasedCanon(
  ctx: ChatAccountingContext,
  statements: BatchStmt[],
  args: {
    readonly snapshot: NonNullable<Awaited<ReturnType<ChatAccountingContext["resolveRetainedChatRebase"]>>>;
    readonly rekeys: RetainedChatRekeys;
    readonly ownerId: UserId;
    readonly sign: 1 | -1;
    readonly characterOnly: boolean;
  },
): void {
  const now = ctx.now();
  const apply = args.characterOnly ? ctx.applyCharacterStatsDelta : ctx.applyStatsDelta;
  for (const slot of args.snapshot.slots) {
    const replacement = slot.characterId === null ? undefined : args.rekeys.characters.get(slot.characterId);
    if (args.characterOnly && replacement === undefined) {
      continue;
    }
    const voice = rebasedVoice(slot.characterId, replacement, args.sign);
    // D167 credits the global voice row only once to its actual owner; ends if this accounting comparison becomes authority.
    if (args.characterOnly && (voice === null || args.snapshot.characterOwners.get(voice) !== args.ownerId)) {
      continue;
    }
    const deltas = rebasedSlotDeltas(slot, args, voice, now);
    for (const delta of deltas) {
      apply(statements, ctx.db, delta);
    }
  }
}

function rebasedVoice(original: CharacterId | null, replacement: CharacterId | undefined, sign: 1 | -1): CharacterId | null {
  return sign > 0 ? (replacement ?? original) : original;
}

function rebasedSlotDeltas(
  slot: NonNullable<Awaited<ReturnType<ChatAccountingContext["resolveRetainedChatRebase"]>>>["slots"][number],
  args: Parameters<typeof appendRebasedCanon>[2],
  voice: CharacterId | null,
  now: number,
): readonly StatsDelta[] {
  const ownerSlot = { ...slot, characterId: args.characterOnly ? voice : null };
  const variants = args.snapshot.variants.filter((variant) => variant.messageId === slot.id);
  const selected = variants.find((variant) => variant.id === slot.selectedVariantId) ?? null;
  return [
    ...canonMessageDelta({ ownerId: args.ownerId, row: canonRowOf(ownerSlot, selected, variants.length), sign: args.sign, now }),
    ...variants
      .filter((variant) => variant.id !== slot.selectedVariantId)
      .flatMap((variant) =>
        swipeVariantDelta({
          ownerId: args.ownerId,
          row: swipeRowOf(ownerSlot, variant),
          sign: args.sign,
          now,
        }),
      ),
  ];
}

/** A non-selected variant's contribution excludes selected cost, cache and context. */
export function swipeRowOf(
  slot: Pick<MessageView, "characterId" | "createdAt">,
  variant: typeof messageVariants.$inferSelect,
): Parameters<typeof swipeVariantDelta>[0]["row"] {
  return {
    characterId: slot.characterId,
    msgCreatedAt: slot.createdAt,
    content: variant.content,
    tokensIn: variant.tokensIn,
    tokensOut: variant.tokensOut,
    tokenProvenance: variant.tokenProvenance,
    genStartedAt: variant.genStartedAt,
    genFinishedAt: variant.genFinishedAt,
    model: variant.model,
    provider: variant.provider,
    reasoning: variant.reasoning,
    metadata: variant.metadata,
  };
}

/** Convert nullable historical attribution into the only model-stats identities the write contract admits.
 * A blank model has no bucket; a missing/malformed provider takes the ruled `(unknown)` bucket. */
function statsModelKey(model: string | null, provider: string | null): Pick<StatsDelta, "model" | "provider"> {
  if (model === null) {
    return { model: null, provider: null };
  }
  const parsedModel = modelIdSchema.safeParse(model);
  if (!parsedModel.success) {
    return { model: null, provider: null };
  }
  const parsedProvider = provider === null ? null : (providerIdSchema.safeParse(provider).data ?? null);
  return modelKey(parsedModel.data, parsedProvider);
}

/** The committed economics a turn-delta builder reads. All nullable — an unreported field contributes
 *  nothing (a sparse patch; never a fabricated zero). */
interface TurnEconomicsInput {
  readonly content: string;
  readonly reasoning?: string | null | undefined;
  readonly model?: string | null | undefined;
  readonly provider?: string | null | undefined;
  readonly tokensIn?: number | null | undefined;
  readonly tokensOut?: number | null | undefined;
  readonly tokenProvenance?: TokenProvenance | undefined;
  readonly cacheReadTokens?: number | null | undefined;
  readonly cacheWriteTokens?: number | null | undefined;
  readonly costUsd?: number | null | undefined;
  /** `estimated` when a route's price produced `costUsd` because the provider reported none. */
  readonly costProvenance?: TokenProvenance | null | undefined;
  readonly genTimeMs?: number | null | undefined;
  /** The generation's context window → `owner_stats.maxContextTokens` (a MAX extremum, owner grain only). */
  readonly contextWindow?: number | null | undefined;
  /** The variant's PARSED metadata sidecar (§5.3c class 3) — read for `reasoning_duration` only. The
   *  swipe/continue builders below read the same key off the COMMITTED row; this is the new-slot path's copy
   *  of it, so all three modes contribute reasoning time and the live writer can't drift from a rebuild on
   *  this column. The key is a typed `number | undefined` here because the column's shape is closed — a
   *  reader naming a key no writer produces stops compiling instead of rendering 0 forever. */
  readonly metadata?: VariantMetadata | null | undefined;
}

/** Set `target[key]` only when `value` is a real number (omit absent economics). */
function setNum(target: Record<string, number>, key: string, value: number | null | undefined): void {
  if (typeof value === "number") {
    target[key] = value;
  }
}

/** True when `v` is a real number (the sparse-patch include test for a conditional object spread). */
function has(v: number | null | undefined): v is number {
  return typeof v === "number";
}

function tokenProvenanceOf(e: Pick<TurnEconomicsInput, "tokensIn" | "tokensOut" | "tokenProvenance">): TokenProvenance {
  return e.tokenProvenance ?? (has(e.tokensIn) || has(e.tokensOut) ? "measured" : "unrecorded");
}

const TOKEN_SAMPLE_PREFIXES = ["", "daily", "model"] as const;
type TokenSamplePrefix = (typeof TOKEN_SAMPLE_PREFIXES)[number];
/** The token-sample stats columns of every grain, measured and estimated. */
type TokenSampleDelta = Partial<Pick<StatsDelta, Extract<keyof StatsDelta, `${string}${"Measured" | "Estimated"}Samples`>>>;
/** One grain's sample columns for one provenance, each side a delta that adds `sign` to its column. */
type TokenSampleColumns = (sign: number) => { readonly tokensIn: TokenSampleDelta; readonly tokensOut: TokenSampleDelta };
// Spelled as literal keys of a delta, so the compiler checks every column name.
const TOKEN_SAMPLE_COLUMNS: Readonly<Record<TokenSamplePrefix, Readonly<Record<Exclude<TokenProvenance, "unrecorded">, TokenSampleColumns>>>> = {
  "": {
    measured: (sign) => ({ tokensIn: { tokensInMeasuredSamples: sign }, tokensOut: { tokensOutMeasuredSamples: sign } }),
    estimated: (sign) => ({ tokensIn: { tokensInEstimatedSamples: sign }, tokensOut: { tokensOutEstimatedSamples: sign } }),
  },
  daily: {
    measured: (sign) => ({ tokensIn: { dailyTokensInMeasuredSamples: sign }, tokensOut: { dailyTokensOutMeasuredSamples: sign } }),
    estimated: (sign) => ({ tokensIn: { dailyTokensInEstimatedSamples: sign }, tokensOut: { dailyTokensOutEstimatedSamples: sign } }),
  },
  model: {
    measured: (sign) => ({ tokensIn: { modelTokensInMeasuredSamples: sign }, tokensOut: { modelTokensOutMeasuredSamples: sign } }),
    estimated: (sign) => ({ tokensIn: { modelTokensInEstimatedSamples: sign }, tokensOut: { modelTokensOutEstimatedSamples: sign } }),
  },
};

function tokenSampleSlice(args: {
  readonly prefix: TokenSamplePrefix;
  readonly provenance: TokenProvenance;
  readonly tokensIn: number | null | undefined;
  readonly tokensOut: number | null | undefined;
  readonly sign?: number;
}): TokenSampleDelta {
  const { prefix, provenance, tokensIn, tokensOut, sign = 1 } = args;
  if (provenance === "unrecorded") {
    return {};
  }
  const columns = TOKEN_SAMPLE_COLUMNS[prefix][provenance](sign);
  return { ...(has(tokensIn) ? columns.tokensIn : {}), ...(has(tokensOut) ? columns.tokensOut : {}) };
}

/** The decoupled model_stats slice (null model ⇒ `{}` — apply skips the model row). */
function modelSliceFor(model: string | null, e: TurnEconomicsInput): Partial<StatsDelta> {
  if (model === null) {
    return {};
  }
  const reasoningMs = reasoningMsOf(e.metadata ?? null);
  const tokenProvenance = tokenProvenanceOf(e);
  return {
    modelGenerations: 1,
    // A gen-time sample is counted only when a gen time is present, symmetric with the delete mirror.
    modelGenSamples: has(e.genTimeMs) ? 1 : 0,
    ...(typeof e.reasoning === "string" && e.reasoning.trim().length > 0 ? { modelReasoningGenerations: 1 } : {}),
    ...(reasoningMs > 0 ? { modelReasoningMs: reasoningMs } : {}),
    ...(has(e.tokensIn) ? { modelTokensIn: e.tokensIn } : {}),
    ...(has(e.tokensOut) ? { modelTokensOut: e.tokensOut } : {}),
    ...tokenSampleSlice({ prefix: "model", provenance: tokenProvenance, tokensIn: e.tokensIn, tokensOut: e.tokensOut }),
    ...modelCostSlice(e),
    ...(has(e.genTimeMs) ? { modelGenTimeMs: e.genTimeMs } : {}),
    ...(has(e.cacheReadTokens) ? { modelCacheReadTokens: e.cacheReadTokens } : {}),
    ...(has(e.cacheWriteTokens) ? { modelCacheWriteTokens: e.cacheWriteTokens } : {}),
  };
}

/** The model grain's cost columns: the total and its sample, the estimated share, and legacy notional samples. */
function modelCostSlice(e: TurnEconomicsInput): Partial<StatsDelta> {
  const notionalSamples = legacyNotionalCostSamples(e.costUsd, e.metadata);
  return {
    ...(has(e.costUsd) ? { modelCostUsd: e.costUsd, modelCostSamples: 1 } : {}),
    ...(has(e.costUsd) && e.costProvenance === "estimated" ? { modelEstimatedCostUsd: e.costUsd } : {}),
    ...(notionalSamples > 0 ? { modelNotionalCostSamples: notionalSamples } : {}),
  };
}

/**
 * Build the per-canon-write delta for a freshly-committed assistant turn (one new message). `characterId`
 * null ⇒ `character_stats` is skipped. The model slice is decoupled from the scalar tokens (a later swipe
 * on a different model emits its own model-only delta).
 */
function legacyAssistantTurnDelta(params: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId | null;
  readonly economics: TurnEconomicsInput;
  readonly now: number;
}): StatsDelta {
  const e = params.economics;
  const { model, provider } = statsModelKey(e.model ?? null, e.provider ?? null);
  const optional: Record<string, number> = {};
  setNum(optional, "tokensIn", e.tokensIn);
  setNum(optional, "tokensOut", e.tokensOut);
  setNum(optional, "cacheReadTokens", e.cacheReadTokens);
  setNum(optional, "cacheWriteTokens", e.cacheWriteTokens);
  setNum(optional, "costUsd", e.costUsd);
  setNum(optional, "genTimeMs", e.genTimeMs);
  setNum(optional, "dailyTokensIn", e.tokensIn);
  setNum(optional, "dailyTokensOut", e.tokensOut);
  // A reasoningGeneration counts only on trim().length > 0 (a whitespace-only thinking block is not one).
  const hasReasoning = typeof e.reasoning === "string" && e.reasoning.trim().length > 0;
  // The measured reasoning window the turn stamped into the variant's metadata. Before it had a live
  // producer this was structurally always 0 here, which is why the new-slot builder never carried it while
  // the swipe/continue builders (reading the committed row) did — a drift that could not fire until now.
  const reasoningMs = reasoningMsOf(e.metadata ?? null);
  const tokenProvenance = tokenProvenanceOf(e);
  const notionalSamples = legacyNotionalCostSamples(e.costUsd, e.metadata);
  return {
    ownerId: params.ownerId,
    characterId: params.characterId,
    bucketStart: statsBucketStart(params.now),
    model,
    provider,
    assistantTurns: 1,
    assistantWords: wordCount(e.content),
    contentChars: e.content.length,
    genSamples: typeof e.genTimeMs === "number" ? 1 : 0,
    ...(hasReasoning ? { reasoningGenerations: 1 } : {}),
    ...(reasoningMs > 0 ? { reasoningMs } : {}),
    ...(has(e.contextWindow) ? { maxContextTokens: e.contextWindow } : {}),
    ...tokenSampleSlice({ prefix: "", provenance: tokenProvenance, tokensIn: e.tokensIn, tokensOut: e.tokensOut }),
    ...tokenSampleSlice({ prefix: "daily", provenance: tokenProvenance, tokensIn: e.tokensIn, tokensOut: e.tokensOut }),
    ...(has(e.costUsd) ? { costSamples: 1 } : {}),
    ...(has(e.costUsd) && e.costProvenance === "estimated" ? { estimatedCostUsd: e.costUsd } : {}),
    ...(notionalSamples > 0 ? { notionalCostSamples: notionalSamples } : {}),
    lastAt: params.now,
    now: params.now,
    ...optional,
    ...modelSliceFor(model, e),
  };
}

/**
 * Build the per-canon-write delta for a committed user message. `characterId` must be null: the rebuild's
 * per-character grain folds assistant slots only, so a user turn contributes to owner+timeline grains alone.
 */
export function userMessageDelta(params: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId | null;
  readonly content: string;
  readonly now: number;
}): StatsDelta {
  return {
    ownerId: params.ownerId,
    characterId: params.characterId,
    bucketStart: statsBucketStart(params.now),
    model: null,
    provider: null,
    userTurns: 1,
    userWords: wordCount(params.content),
    contentChars: params.content.length,
    lastAt: params.now,
    now: params.now,
  };
}

// Canon-mutator builders: start-chat/edit/delete/fork push their rollup delta into the same canon batch.
// Each mirrors the rebuild's folds with a SIGN so a delete emits the exact negative of the rebuild's
// contribution.

/** One canon row (slot ⋈ its selected variant) as the delta input — the same fields the rebuild's message
 *  stream reads. */
interface CanonRowInput {
  readonly characterId: CharacterId | null;
  readonly role: MessageRole;
  readonly createdAt: number;
  readonly content: string | null;
  readonly tokensIn: number | null;
  readonly tokensOut: number | null;
  readonly tokenProvenance: TokenProvenance;
  readonly costUsd: number | null;
  readonly costProvenance: TokenProvenance;
  readonly cacheReadTokens: number | null;
  readonly cacheWriteTokens: number | null;
  readonly contextWindow: number | null;
  readonly genStartedAt: number | null;
  readonly genFinishedAt: number | null;
  readonly model: string | null;
  readonly provider: string | null;
  readonly reasoning: string | null;
  /** The variant's PARSED sidecar (§5.3c class 3 — `parseVariantMetadata` at the query seam). `null` on the
   *  paths that build a row from something other than a committed variant read (an edit, a fork's source, a
   *  claim) and have no sidecar to carry. */
  readonly metadata: VariantMetadata | null;
  readonly selectedIdx: number | null;
  readonly variantCount: number;
}

/** One non-selected variant (a swipe) as the delta input — the rebuild's swipe stream fields. */
interface SwipeRowInput {
  readonly characterId: CharacterId | null;
  readonly msgCreatedAt: number;
  readonly content: string | null;
  readonly tokensIn: number | null;
  readonly tokensOut: number | null;
  readonly tokenProvenance: TokenProvenance;
  readonly genStartedAt: number | null;
  readonly genFinishedAt: number | null;
  readonly model: string | null;
  readonly provider: string | null;
  readonly reasoning: string | null;
  /** The variant's PARSED sidecar — the {@link CanonRowInput.metadata} twin. */
  readonly metadata: VariantMetadata | null;
}

/** metadata.reasoning_duration as non-negative rounded ms, or 0 (mirrors the rebuild's `reasoningMsOf`).
 *  The key has ONE home (`VARIANT_METADATA_REASONING_MS_KEY`), shared with the live turn's writer — this
 *  reader is the half the live producer feeds. The blob arrives PARSED
 *  (`parseVariantMetadata` at the query seam), so the value is already `number | undefined`: the finite
 *  guard is about the VALUE (a negative or zero window is not a measurement), never about the type. */
function reasoningMsOf(metadata: VariantMetadata | null): number {
  const d = metadata?.[VARIANT_METADATA_REASONING_MS_KEY];
  return d !== undefined && Number.isFinite(d) && d > 0 ? Math.round(d) : 0;
}

/** The completed gen window (gf−gs) when both bounds are present and ordered, else null (rebuild twin). */
function genDurationMs(gs: number | null, gf: number | null): number | null {
  return gs !== null && gf !== null && gf >= gs ? gf - gs : null;
}

/** A non-empty reasoning snapshot was recorded (rebuild twin). */
function hasReasoningText(reasoning: string | null): boolean {
  return reasoning !== null && reasoning.trim().length > 0;
}

/** A signed canon contribution without its MAX candidates. A retraction is this body alone: last activity and
 *  max context cannot be subtracted, so a `-1` carries neither and {@link appendStatsDeltas} re-derives them from
 *  canon in the same batch. Only a turn is activity, so a retraction never stamps a time of its own. */
type CanonContributionBody = Omit<StatsDelta, "lastAt" | "maxContextTokens"> & { readonly lastAt?: never; readonly maxContextTokens?: never };

interface CanonMessageParams {
  readonly ownerId: UserId;
  readonly row: CanonRowInput;
  readonly sign: 1 | -1;
  readonly now: number;
}

/** The full contribution of one canon message (its selected variant) adding to the rollups — the live mirror of the
 *  rebuild's `foldMessage`, with the activity and context candidates the row itself holds. */
function legacyCanonAddition(params: CanonMessageParams): StatsDelta {
  const body = canonContributionBody(params);
  return { ...body, lastAt: params.row.createdAt, ...(params.row.contextWindow !== null ? { maxContextTokens: params.row.contextWindow } : {}) };
}

// The retraction producers are typed `CanonContributionBody`, so a stamped time inside one fails `tsc`.
function legacyCanonRetraction(params: CanonMessageParams): CanonContributionBody {
  return canonContributionBody(params);
}

function withoutActivity(delta: StatsDelta): CanonContributionBody {
  const { lastAt: _lastAt, maxContextTokens: _maxContextTokens, ...rest } = delta;
  return rest;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: a flat signed field-mapping of the rebuild's fold — every ternary is one column, no nesting; splitting it would scatter the drift-gate mirror.
function canonContributionBody(params: {
  readonly ownerId: UserId;
  readonly row: CanonRowInput;
  readonly sign: 1 | -1;
  readonly now: number;
}): CanonContributionBody {
  const { row, sign } = params;
  const fields = MESSAGE_TALLY_FIELDS[row.role];
  const isAssistant = fields.turns === "assistantTurns";
  const words = wordCount(row.content ?? "") * sign;
  const gen = genDurationMs(row.genStartedAt, row.genFinishedAt);
  const reasoningMs = reasoningMsOf(row.metadata) * sign;
  const { model, provider } = statsModelKey(row.model, row.provider);
  const creditsModel = isAssistant && row.model !== null;
  const tokensIn = (row.tokensIn ?? 0) * sign;
  const tokensOut = (row.tokensOut ?? 0) * sign;
  const costUsd = (row.costUsd ?? 0) * sign;
  const estimatedCostUsd = row.costProvenance === "estimated" ? costUsd : 0;
  const cacheR = (row.cacheReadTokens ?? 0) * sign;
  const cacheW = (row.cacheWriteTokens ?? 0) * sign;
  const settled = row.variantCount > 1 && row.selectedIdx !== null;
  const reasoningGen = isAssistant && hasReasoningText(row.reasoning) ? sign : 0;
  const notionalSamples = legacyNotionalCostSamples(row.costUsd, row.metadata) * sign;
  return {
    ownerId: params.ownerId,
    // Per-char grain is assistant-only (the rebuild's foldMessageChar) — a user/system row is owner+timeline.
    characterId: isAssistant ? row.characterId : null,
    bucketStart: statsBucketStart(row.createdAt),
    model: creditsModel ? model : null,
    provider: creditsModel ? provider : null,
    userTurns: fields.turns === "userTurns" ? sign : 0,
    assistantTurns: isAssistant ? sign : 0,
    systemTurns: fields.turns === "systemTurns" ? sign : 0,
    userWords: fields.words === "userWords" ? words : 0,
    // Non-user (assistant + system) words land in assistantWords.
    assistantWords: fields.words === "assistantWords" ? words : 0,
    contentChars: (row.content?.length ?? 0) * sign,
    tokensIn,
    tokensOut,
    dailyTokensIn: tokensIn,
    dailyTokensOut: tokensOut,
    ...tokenSampleSlice({ prefix: "", provenance: row.tokenProvenance, tokensIn: row.tokensIn, tokensOut: row.tokensOut, sign }),
    ...tokenSampleSlice({ prefix: "daily", provenance: row.tokenProvenance, tokensIn: row.tokensIn, tokensOut: row.tokensOut, sign }),
    costUsd,
    costSamples: row.costUsd !== null ? sign : 0,
    ...(notionalSamples !== 0 ? { notionalCostSamples: notionalSamples } : {}),
    ...(estimatedCostUsd !== 0 ? { estimatedCostUsd } : {}),
    cacheReadTokens: cacheR,
    cacheWriteTokens: cacheW,
    reasoningMs,
    genTimeMs: gen !== null ? gen * sign : 0,
    genSamples: gen !== null ? sign : 0,
    reasoningGenerations: reasoningGen,
    variantMessages: settled ? sign : 0,
    activeIdxSum: settled ? row.selectedIdx * sign : 0,
    now: params.now,
    ...canonModelSlice(creditsModel, {
      sign,
      tokensIn: row.tokensIn,
      tokensOut: row.tokensOut,
      gen,
      reasoningGen,
      reasoningMs,
      costUsd,
      costSamples: row.costUsd !== null ? sign : 0,
      notionalCostSamples: notionalSamples,
      estimatedCostUsd,
      tokenProvenance: row.tokenProvenance,
      cacheR,
      cacheW,
    }),
  };
}

/** The model slice of {@link canonMessageDelta}. Empty when the row credits no model bucket. */
function canonModelSlice(
  creditsModel: boolean,
  v: {
    readonly sign: 1 | -1;
    readonly tokensIn: number | null;
    readonly tokensOut: number | null;
    readonly gen: number | null;
    readonly reasoningGen: number;
    readonly reasoningMs: number;
    readonly costUsd: number;
    readonly costSamples: number;
    readonly notionalCostSamples: number;
    readonly estimatedCostUsd: number;
    readonly tokenProvenance: TokenProvenance;
    readonly cacheR: number;
    readonly cacheW: number;
  },
): Partial<Omit<StatsDelta, "lastAt" | "maxContextTokens">> {
  if (!creditsModel) {
    return {};
  }
  return {
    modelGenerations: v.sign,
    modelTokensIn: (v.tokensIn ?? 0) * v.sign,
    modelTokensOut: (v.tokensOut ?? 0) * v.sign,
    ...tokenSampleSlice({ prefix: "model", provenance: v.tokenProvenance, tokensIn: v.tokensIn, tokensOut: v.tokensOut, sign: v.sign }),
    modelGenTimeMs: v.gen !== null ? v.gen * v.sign : 0,
    modelGenSamples: v.gen !== null ? v.sign : 0,
    modelReasoningGenerations: v.reasoningGen,
    modelReasoningMs: v.reasoningMs,
    modelCostUsd: v.costUsd,
    modelCostSamples: v.costSamples,
    ...(v.notionalCostSamples !== 0 ? { modelNotionalCostSamples: v.notionalCostSamples } : {}),
    ...(v.estimatedCostUsd !== 0 ? { modelEstimatedCostUsd: v.estimatedCostUsd } : {}),
    modelCacheReadTokens: v.cacheR,
    modelCacheWriteTokens: v.cacheW,
  };
}

/**
 * The contribution of one non-selected variant (a swipe) as a signed delta — the live mirror of the
 * rebuild's `foldSwipe`/`foldSwipeChar`: swipes credit the re-roll counters + scalar tokens but not the
 * daily token slice, and their model bucket carries no cost/cache.
 */
function legacySwipeVariantDelta(params: {
  readonly ownerId: UserId;
  readonly row: SwipeRowInput;
  readonly sign: 1 | -1;
  readonly now: number;
}): CanonContributionBody {
  const { row, sign } = params;
  const gen = genDurationMs(row.genStartedAt, row.genFinishedAt);
  const reasoningMs = reasoningMsOf(row.metadata) * sign;
  const { model, provider } = statsModelKey(row.model, row.provider);
  const creditsModel = row.model !== null;
  const tokensIn = (row.tokensIn ?? 0) * sign;
  const tokensOut = (row.tokensOut ?? 0) * sign;
  const reasoningGen = hasReasoningText(row.reasoning) ? sign : 0;
  return {
    ownerId: params.ownerId,
    characterId: row.characterId,
    bucketStart: statsBucketStart(row.msgCreatedAt),
    model: creditsModel ? model : null,
    provider: creditsModel ? provider : null,
    swipes: sign,
    swipeWords: wordCount(row.content ?? "") * sign,
    contentChars: (row.content?.length ?? 0) * sign,
    tokensIn,
    tokensOut,
    ...tokenSampleSlice({ prefix: "", provenance: row.tokenProvenance, tokensIn: row.tokensIn, tokensOut: row.tokensOut, sign }),
    reasoningMs,
    genTimeMs: gen !== null ? gen * sign : 0,
    genSamples: gen !== null ? sign : 0,
    reasoningGenerations: reasoningGen,
    now: params.now,
    ...(creditsModel
      ? {
          modelGenerations: sign,
          modelTokensIn: tokensIn,
          modelTokensOut: tokensOut,
          ...tokenSampleSlice({ prefix: "model", provenance: row.tokenProvenance, tokensIn: row.tokensIn, tokensOut: row.tokensOut, sign }),
          modelGenTimeMs: gen !== null ? gen * sign : 0,
          modelGenSamples: gen !== null ? sign : 0,
          modelReasoningGenerations: reasoningGen,
          modelReasoningMs: reasoningMs,
        }
      : {}),
  };
}

/** One transcript contribution followed by the selected variant's ordered economic facts. */
export function assistantTurnDelta(params: Parameters<typeof legacyAssistantTurnDelta>[0]): readonly StatsDelta[] {
  const legs = params.economics.metadata?.usageLegs;
  if (legs === undefined || legs.length === 0) {
    return [legacyAssistantTurnDelta(params)];
  }
  const economics = {
    ...params.economics,
    tokensIn: null,
    tokensOut: null,
    costUsd: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    tokenProvenance: "unrecorded" as const,
  };
  return [
    legacyAssistantTurnDelta({ ...params, economics }),
    ...legs.map((leg) =>
      variantUsageLegDelta({
        ownerId: params.ownerId,
        characterId: params.characterId,
        leg,
        selected: true,
        sign: 1,
        now: params.now,
      }),
    ),
  ];
}

// A row whose economics ride its usage legs contributes its transcript alone; the legs carry the economics.
function transcriptOnly(row: CanonRowInput): CanonRowInput {
  return { ...row, tokensIn: null, tokensOut: null, costUsd: null, cacheReadTokens: null, cacheWriteTokens: null, tokenProvenance: "unrecorded" };
}

function legDelta(params: CanonMessageParams, leg: GenerationUsageLeg): StatsDelta {
  return variantUsageLegDelta({
    ownerId: params.ownerId,
    characterId: params.row.role === "assistant" ? params.row.characterId : null,
    leg,
    selected: true,
    sign: params.sign,
    now: params.now,
  });
}

function canonMessageRetraction(params: CanonMessageParams): readonly CanonContributionBody[] {
  const legs = params.row.metadata?.usageLegs;
  if (legs === undefined || legs.length === 0) {
    return [legacyCanonRetraction(params)];
  }
  return [legacyCanonRetraction({ ...params, row: transcriptOnly(params.row) }), ...legs.map((leg) => withoutActivity(legDelta(params, leg)))];
}

function canonMessageAddition(params: CanonMessageParams): readonly StatsDelta[] {
  const legs = params.row.metadata?.usageLegs;
  if (legs === undefined || legs.length === 0) {
    return [legacyCanonAddition(params)];
  }
  return [legacyCanonAddition({ ...params, row: transcriptOnly(params.row) }), ...legs.map((leg) => legDelta(params, leg))];
}

/** Signed selected-variant transcript and economics, preserving the legacy singleton unchanged. A `-1` is a
 *  retraction and carries no activity or context candidate. */
export function canonMessageDelta(params: CanonMessageParams): readonly StatsDelta[] {
  return params.sign < 0 ? canonMessageRetraction(params) : canonMessageAddition(params);
}

/** Non-selected legs carry token samples, never selected cost/cache or daily-token contributions. A `-1` is a
 *  retraction and carries no activity or context candidate, as in {@link canonMessageDelta}. */
export function swipeVariantDelta(params: Parameters<typeof legacySwipeVariantDelta>[0]): readonly StatsDelta[] {
  const legs = params.row.metadata?.usageLegs;
  if (legs === undefined || legs.length === 0) {
    return [legacySwipeVariantDelta(params)];
  }
  const row = { ...params.row, tokensIn: null, tokensOut: null, tokenProvenance: "unrecorded" as const };
  const legOf = (leg: GenerationUsageLeg): StatsDelta =>
    variantUsageLegDelta({ ownerId: params.ownerId, characterId: params.row.characterId, leg, selected: false, sign: params.sign, now: params.now });
  return [legacySwipeVariantDelta({ ...params, row }), ...legs.map((leg) => (params.sign < 0 ? withoutActivity(legOf(leg)) : legOf(leg)))];
}

/**
 * The chat-created contribution of a room's PRIMARY seat (`start-chat`/`fork`): the owner-grain +1 chats
 * and +1 daily chatsCreated that the room itself contributes, PLUS that seat's own census bump
 * ({@link seatChatDelta}'s payload), the fork lineage counters, and the firstAt extremum candidate.
 *
 * EVERY OTHER SEAT RIDES ONE {@link seatChatDelta} — the room counts ONCE for the owner and ONCE
 * PER SEAT for the census, which is exactly what the rebuild derives
 * (`rebuild-from-canon.ts::loadChatMeta`, `COUNT(DISTINCT cp.chat_id)` per character).
 *
 * @remarks `newCharacter` is `true` when this creation is the primary character's first chat. A fork is
 *  never a first chat.
 */
export function chatCreatedDelta(params: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId | null;
  readonly forked: boolean;
  readonly newCharacter: boolean;
  readonly now: number;
}): StatsDelta {
  return {
    ...seatChatDelta(params),
    chats: 1,
    chatsCreated: 1,
    ...(params.forked ? { forkedChats: 1 } : {}),
  };
}

/**
 * The contribution of ONE character SEAT in a room: the per-character room census (+1 on the seat's
 * `chats` column, +1 its fork counter when the room is a fork) and that character's first-chat extremum
 * candidate, plus the `owner_stats.characters` bump when this is the character's first chat. A seat is not
 * a turn, so it carries no last-activity candidate; the rebuild reads last activity from messages alone.
 *
 * It carries NO owner-grain `chats`/`chatsCreated`: the room is one room however many characters sit in it,
 * so only the primary seat's {@link chatCreatedDelta} counts it for the owner and the timeline bucket. Used for every
 * founding seat past the first (`verbs/claim-chat.ts`), every copied seat of a fork (`verbs/fork.ts`), and
 * a character seated into a live room (`verbs/participants.ts::addCharacterToChat`).
 */
export function seatChatDelta(params: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId | null;
  readonly forked: boolean;
  readonly newCharacter: boolean;
  readonly now: number;
}): StatsDelta {
  return {
    ownerId: params.ownerId,
    characterId: params.characterId,
    bucketStart: statsBucketStart(params.now),
    model: null,
    provider: null,
    characterChats: 1,
    ...(params.forked ? { characterForkedChats: 1 } : {}),
    ...(params.newCharacter ? { newCharacter: true } : {}),
    firstAt: params.now,
    now: params.now,
  };
}

/**
 * The net contribution of an in-place content edit: `words(new) − words(old)` on the role bucket + the
 * UTF-16 code-unit diff, bucketed on the slot's original creation time (the rebuild folds by `createdAt`, not the edit time).
 * An edit is not a turn, so it carries no last-activity candidate.
 */
export function editMessageDelta(params: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId | null;
  readonly role: MessageRole;
  readonly createdAt: number;
  readonly oldContent: string;
  readonly newContent: string;
  readonly now: number;
}): StatsDelta {
  const fields = MESSAGE_TALLY_FIELDS[params.role];
  const isAssistant = fields.turns === "assistantTurns";
  const wordsDiff = wordCount(params.newContent) - wordCount(params.oldContent);
  const charsDiff = params.newContent.length - params.oldContent.length;
  return {
    ownerId: params.ownerId,
    characterId: isAssistant ? params.characterId : null,
    bucketStart: statsBucketStart(params.createdAt),
    model: null,
    provider: null,
    userWords: fields.words === "userWords" ? wordsDiff : 0,
    assistantWords: fields.words === "assistantWords" ? wordsDiff : 0,
    contentChars: charsDiff,
    now: params.now,
  };
}

/** The net reasoning-presence contribution of an in-place selected-variant edit. Rebuild counts a
 *  generation only for a non-blank assistant reasoning body; text changes within the same presence arm are
 *  a zero delta, but still pass through the live writer so the canon-version fence advances atomically. */
export function editReasoningDelta(params: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId | null;
  readonly role: MessageRole;
  readonly createdAt: number;
  readonly model: string | null;
  readonly provider: string | null;
  readonly oldReasoning: string | null;
  readonly newReasoning: string | null;
  readonly now: number;
}): StatsDelta {
  const assistant = params.role === "assistant";
  const present = (value: string | null): number => Number(value !== null && value.trim().length > 0);
  const diff = assistant ? present(params.newReasoning) - present(params.oldReasoning) : 0;
  return {
    ownerId: params.ownerId,
    characterId: assistant ? params.characterId : null,
    bucketStart: statsBucketStart(params.createdAt),
    ...statsModelKey(assistant ? params.model : null, assistant ? params.provider : null),
    reasoningGenerations: diff,
    modelReasoningGenerations: diff,
    now: params.now,
  };
}
