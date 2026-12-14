// domain/chat/persistence/canon-write — the production canon writer, the explicit named exception to
// "persistence is queries only": it builds the INSERT/UPDATE statements that commit a message slot + its
// variants. Every statement is a `BatchStmt` the engine commits atomically in one `db.batch`.
//
// The 3-step dance (the circular FK: `messages.selectedVariantId → message_variants.id` and
// `message_variants.messageId → messages.id`): insert the slot with a null pointer, insert the first
// variant, then update the slot's pointer to it. FK-safe in emitted order.
//
// Determinism: every id, `seq`, and `createdAt` is caller-stamped — no ambient mint.
//
// No `loadCanonHistory`-style read here: a fresh insert's `MessageView` is fully known from the stamped
// inputs, so {@link buildCommittedMessageView} reconstructs it instead of a round-trip.

import type {
  AssembledPrompt,
  ChatReasoningPart,
  MacroFreezeRecord,
  MESSAGE_TEXT_CAPPED_COLUMNS,
  MessageAssetOrigin,
  MessageView,
  ProviderExecutedItem,
  RequestIds,
  RoomClaim,
  TokenLogprob,
  TokenProvenance,
  ToolCallRecord,
  TurnInitiator,
  UserMacroDraws,
  VariantMetadata,
} from "@orb/contracts/chat";
import {
  DEFAULT_MESSAGE_KIND,
  MESSAGE_TEXT_MAX_CHARS,
  parseVariantMetadata,
  VARIANT_METADATA_RATE_LIMIT_KEY,
  VARIANT_METADATA_REASONING_REDACTED_KEY,
  variantRunFactsOf,
} from "@orb/contracts/chat";
import type { CostDetails, NormalizedFinishReason, ProviderGenerationId, ProviderId, ResponseCache, TokenDetails } from "@orb/contracts/inference";
import { unpricedReasonOf } from "@orb/contracts/inference";
import type { IntentEffortLevel, UserIntent } from "@orb/contracts/preset";
import type { Db } from "@orb/db";
import { chatParticipants, chats, messageAssets, messages, messageVariants } from "@orb/db";
import type { AwaitableBatchStmt, BatchStmt } from "@orb/db/query";
import { batchMany, batchStmt, isConstraintViolation } from "@orb/db/query";
import type { AssetId, CharacterId, ChatId, MessageAssetId, MessageId, MessageVariantId, ModelId, PersonaId, UserConnectionId, UserId } from "@orb/kit/ids";
import type { VarOp } from "@orb/kit/macro";
import type { MessageKind, ParticipantRole } from "@orb/kit/message-author";
import type { MessageRole } from "@orb/kit/message-role";
import type { SQL } from "drizzle-orm";
import { and, eq, exists, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { ContinueRestorePlan, ContinueSnapshot } from "../contract/continuation.ts";
import { CHAT_OP_CODES, ChatOperationError } from "../contract/errors.ts";
import type { DeliveredCue } from "../contract/results.ts";
import { sameStandingRoles } from "../substrate/index.ts";
import { modalitySplitOf, variantWordCutsOf } from "../substrate/messages.ts";
import { costUsageOf, reasoningMarkOf } from "../substrate/usage.ts";
import { loadMaxMessageSeq } from "./queries.ts";

/** Only the known first required-parent write may become a stale-source domain refusal. */
export function isRetainedParentFenceViolation(error: unknown): boolean {
  const violation = isConstraintViolation(error);
  return violation?.kind === "not-null" && violation.statementIndex === 0;
}

/** First write: an admitted existing chat id survives unchanged; a declined selection rolls the batch back. The
 *  stamps are the insert's required values only: the conflict arm keeps the existing row, so they are never stored. */
export function retainedChatFenceStatement(db: Db, selection: SQL, now: number): BatchStmt {
  return batchStmt(
    db
      .insert(chats)
      .values({ id: sql`(${selection})`, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: chats.id, set: { id: sql`excluded.id` } }),
  );
}

/** The generation record for one `message_variants` row: all content + economics + the per-swipe snapshot.
 *  Every field but `content` is optional — an unreported economics field stays absent. */
interface CanonVariantInput {
  readonly content: string;
  readonly reasoning?: string | null | undefined;
  readonly model?: ModelId | null | undefined;
  readonly servedModel?: string | null | undefined;
  readonly tokenDetails?: TokenDetails | null | undefined;
  readonly responseCache?: ResponseCache | null | undefined;
  readonly provider?: ProviderId | null | undefined;
  /** ATTRIBUTION (§5.3b): the connection row that generated this swipe (SET NULL on delete); null on a
   *  user-authored row, an import or an edit. */
  readonly connectionId?: UserConnectionId | null | undefined;
  readonly tokensIn?: number | null | undefined;
  readonly tokensOut?: number | null | undefined;
  /** Explicit for imports; provider usage defaults to measured whenever either token column is present. */
  readonly tokenProvenance?: TokenProvenance | undefined;
  readonly cacheReadTokens?: number | null | undefined;
  readonly cacheWriteTokens?: number | null | undefined;
  /** The reasoning share of `tokensOut` where the wire reports one; absent ⇒ NULL. */
  readonly reasoningTokens?: number | null | undefined;
  /** Where `reasoningTokens` came from; absent reads as {@link reasoningMarkOf} says. */
  readonly reasoningTokenProvenance?: TokenProvenance | undefined;
  readonly costUsd?: number | null | undefined;
  /** §5.3c — the SAME tuple as `tokenProvenance`; absent ⇒ `unrecorded`. */
  readonly costProvenance?: TokenProvenance | null | undefined;
  /** The breakdown behind `costUsd` (`cost_details`, parsed by `costDetailsSchema` at any read seam — A4/B8);
   *  absent ⇒ NULL, never an empty record. */
  readonly costDetails?: CostDetails | null | undefined;
  /** The model's reasoning blocks WITH per-wire provenance (`reasoning_parts`) — the replay material
   *  the assembly re-materializes onto the assistant row (`carryReasoning`, §8.8). Absent/[] ⇒ NULL: a turn
   *  whose reasoning carried no provenance has nothing replayable (the converters refuse an unsigned block). */
  readonly reasoningParts?: readonly ChatReasoningPart[] | null | undefined;
  /** The tools the provider ran itself (`provider_items`). Absent/[] ⇒ NULL. */
  readonly providerItems?: readonly ProviderExecutedItem[] | null | undefined;
  /** The reply's token logprobs (`logprobs`, host-plane). Absent/[] ⇒ NULL. */
  readonly logprobs?: readonly TokenLogprob[] | null | undefined;
  /** The cue SHAPE delivered ahead of this generation and its role (`message_variants.cue` + `cue_role`, one value
   *  so the pair is written together); absent ⇒ both NULL. Written at insert only: a continue extends the reply
   *  the same cue preceded. */
  readonly cue?: DeliveredCue | null | undefined;
  readonly contextWindow?: number | null | undefined;
  /** The output cap the backend echoed + the APPLIED reasoning effort (what the wire carried, B1 — the
   *  requested intent is `params`). */
  readonly maxOutputTokens?: number | null | undefined;
  readonly reasoningEffort?: IntentEffortLevel | null | undefined;
  /** The fit-pass boundary — the earliest message actually included in the assembled history this
   *  generation. Null ⇒ nothing was dropped / the fit-pass never ran. */
  readonly contextBoundaryMessageId?: MessageId | null | undefined;
  /** The actual generation window (epoch-ms); copies retain their source window, authored variants record none. */
  readonly genStartedAt?: number | null | undefined;
  readonly genFinishedAt?: number | null | undefined;
  /** The provider's response id for this generation (OpenRouter `gen-…` — the cost key; Anthropic
   *  `msg_…` — the support handle; B7). Absent/null where the wire reports none (agent-sdk / a user-authored row). */
  readonly generationId?: ProviderGenerationId | null | undefined;
  /** The request ids the response headers named; absent/null where it named none. */
  readonly requestIds?: RequestIds | null | undefined;
  readonly ttftMs?: number | null | undefined;
  /** The generation's metadata sidecar (`message_variants.metadata`) — a CLOSED shape (§5.3c class 3), today
   *  carrying exactly one key on this path: the measured reasoning window
   *  (`VARIANT_METADATA_REASONING_MS_KEY`), which the stats rollups extract by JSON path. Typed rather
   *  than a bag, so this writer and those readers are bound by `tsc` — the producer-side half of class 3.
   *  Absent/null ⇒ no sidecar (a turn that never reasoned, a verbatim/greeting seed). NOT on
   *  `VariantEconomics`: the sidecar itself stays server-owned. `MessageView.outputCapReached` is the one
   *  deliberately derived member-visible fact; the ST import writes the same column through its own path. */
  readonly metadata?: VariantMetadata | null | undefined;
  // The NORMALIZED reason (`NORMALIZED_FINISH_REASONS`, CHECK-enforced) — the per-wire raw → normalized fold
  // happens in the runtime; `stopReason` keeps the raw upstream word as provenance.
  readonly finishReason?: NormalizedFinishReason | null | undefined;
  readonly stopReason?: string | null | undefined;
  readonly terminalReason?: string | null | undefined;
  readonly params?: UserIntent | null | undefined;
  readonly promptSnapshot?: AssembledPrompt | null | undefined;
  /** The ordered variable ops this variant applied (the turn's macro op-log). Absent/[] ⇒ no variable
   *  mutations; persisted as-is and folded into `chats.runtime_variables`. */
  readonly variableDelta?: readonly VarOp[] | null | undefined;
  /** The turn's cumulative tool exchange (emission/execution order across every recursion depth).
   *  Null/absent ⇒ a tool-less turn (never []). */
  readonly toolCalls?: readonly ToolCallRecord[] | null | undefined;
  /** The turn's user-macro random-pick draw record (WAVE MU delivery) — frozen ∪ fresh, resolved once at
   *  registry build and immutable for the round. Persisted so a swipe/continue of this variant replays the
   *  identical draw. Absent/null ⇒ the turn drew nothing. */
  readonly macroDraws?: UserMacroDraws | null | undefined;
  /** The pre-freeze / pre-regex authored text this variant's `content` was transformed FROM (the composer
   *  draft, the raw model output). Hand it over unconditionally — the writer stores it only when it actually
   *  differs (rule 1 below), which is what keeps the common case free. HOST-PLANE (never on `MessageView`). */
  readonly rawContent?: string | null | undefined;
  /** The volatile-macro occurrences this commit froze into `content` (the roll/random/clock family), in
   *  occurrence order. Absent/null ⇒ nothing froze. Paired with `rawContent`, it makes the variant's macro
   *  spans re-derivable byte-exactly (and an intentional re-roll possible). HOST-PLANE. */
  readonly macroFreezes?: MacroFreezeRecord | null | undefined;
}

/** The slot attribution (slot-level; a swipe never re-voices). All nullable per role. */
interface CanonSlotAttribution {
  readonly authorUserId?: UserId | null | undefined;
  readonly characterId?: CharacterId | null | undefined;
  readonly personaId?: PersonaId | null | undefined;
}

/** The full input to commit ONE fresh message (slot + its first variant). */
interface InsertCanonMessageParams extends CanonSlotAttribution {
  readonly messageId: MessageId;
  readonly variantId: MessageVariantId;
  readonly chatId: ChatId;
  readonly seq: number;
  readonly role: MessageRole;
  /** The row's declared PURPOSE. Absent ⇒ `standard` (the DB default), so every writer that does not
   *  deliberately declare one stays byte-identical; only the narrator writers pass `'narrator'`. */
  readonly kind?: MessageKind | undefined;
  readonly excludedFromPrompt?: boolean | undefined;
  /** The turn's origin — stamped on the reply SLOT. Absent ⇒ the DB defaults
   *  (`'human'`/0), so every human/character writer stays byte-identical; only an automation-initiated
   *  new-slot turn passes these through. */
  readonly initiator?: TurnInitiator | undefined;
  readonly automationDepth?: number | undefined;
  readonly now: number;
  readonly variant: CanonVariantInput;
}

/** The economics fields shared by the `message_variants` insert AND the `MessageView` read-model — one
 *  home so the committed view can't drift from the persisted row. */
type VariantEconomics = Readonly<
  Pick<
    typeof messageVariants.$inferSelect,
    | "content"
    | "reasoning"
    | "model"
    | "provider"
    | "connectionId"
    | "connectionAttributionProvenance"
    | "tokensIn"
    | "tokensOut"
    | "tokenProvenance"
    | "costProvenance"
    | "cacheReadTokens"
    | "cacheWriteTokens"
    | "costUsd"
    | "contextWindow"
    | "contextBoundaryMessageId"
    | "ttftMs"
    | "finishReason"
    | "stopReason"
    | "terminalReason"
    | "genStartedAt"
    | "genFinishedAt"
    | "generationId"
    | "requestIds"
  >
>;

// The reasoning count and its mark, written together by the insert and the continue re-stamp.
function variantReasoning(v: CanonVariantInput): Pick<typeof messageVariants.$inferInsert, "reasoningTokens" | "reasoningTokenProvenance"> {
  const reasoningTokens = v.reasoningTokens ?? null;
  return { reasoningTokens, reasoningTokenProvenance: reasoningMarkOf(reasoningTokens, v.reasoningTokenProvenance) };
}

/** Normalize a {@link CanonVariantInput}'s economics to the read-seam null contract. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: a flat one-field-per-column `?? null` normalize — every operator is one independent coalesce, zero nesting/branching; splitting it would scatter the one-home economics shape (same posture as `canonMessageDelta` above).
function variantEconomics(v: CanonVariantInput): VariantEconomics {
  const tokensIn = v.tokensIn ?? null;
  const tokensOut = v.tokensOut ?? null;
  const connectionId = v.connectionId ?? null;
  return {
    content: v.content,
    reasoning: checkedText("reasoning", v.reasoning ?? null),
    model: v.model ?? null,
    provider: v.provider ?? null,
    connectionId,
    connectionAttributionProvenance: connectionId === null ? "unrecorded" : "recorded",
    tokensIn,
    tokensOut,
    tokenProvenance: v.tokenProvenance ?? (tokensIn !== null || tokensOut !== null ? "measured" : "unrecorded"),
    cacheReadTokens: v.cacheReadTokens ?? null,
    cacheWriteTokens: v.cacheWriteTokens ?? null,
    costUsd: v.costUsd ?? null,
    costProvenance: v.costProvenance ?? "unrecorded",
    contextWindow: v.contextWindow ?? null,
    contextBoundaryMessageId: v.contextBoundaryMessageId ?? null,
    ttftMs: v.ttftMs ?? null,
    finishReason: v.finishReason ?? null,
    stopReason: v.stopReason ?? null,
    terminalReason: v.terminalReason ?? null,
    genStartedAt: v.genStartedAt ?? null,
    genFinishedAt: v.genFinishedAt ?? null,
    generationId: v.generationId ?? null,
    requestIds: v.requestIds ?? null,
  };
}

// ── THE FREEZE-PROVENANCE RULE (D129-F) ──────────────────────────────────────────────────────────────
// `rawContent`/`macroFreezes` describe how THIS variant's CURRENT `content` came to be, so:
//
//   1. FORWARD (an invariant, enforced here, true of every row): `raw_content` is stored NON-NULL only when
//      it DIFFERS from `content`, and `macro_freezes` non-null only when it is non-empty. No redundant copy
//      of a body ever hits the DB, and no reader has to compare to find out whether the raw says anything.
//   2. NULL means "no distinct pre-transform text is served for this row" — NOT "the authored text was
//      byte-identical". Three ways to get there and only the first is identity: nothing transformed the body;
//      a later content write invalidated the provenance (below); or `verbs/fork.ts`'s host-plane allow-list
//      STRIPPED it on a member→host copy (deliberate — pre-strip bytes must not travel).
//
// The reverse reading ("NULL ⇔ byte-identical") is NOT claimed. It was, and it was false: the fork strip and
// the content-writers below both produce honest NULLs over a body whose authored text differed.
//
// WHY A CONTENT WRITE INVALIDATES: after a hand edit or a continue undo/revert, the stored body is no longer
// the thing this raw + record produced — the record would describe a bake that is not in these bytes, and
// `loadVariantWire` would serve a host that lie. Re-resolving from a pre-edit raw would also resurrect text
// the human deleted (D130's removal reasoning). So a content write that is not the freeze itself CLEARS both
// columns: the edited body is authored, not transformed, and honest absence beats stale provenance.

type CanonBodyColumns = Pick<typeof messageVariants.$inferSelect, "content" | "rawContent" | "macroFreezes">;

// ── THE TEXT CAP ─────────────────────────────────────────────────────────────────────────────────────────
// Every text column a builder below writes passes `checkedText`, so every live canon writer (a send, a reply, a
// continue, an edit, a freeze, a narrator or image post, a greeting seed) meets one cap on the final stored bytes,
// after every macro and regex pass. A refusal throws while the statements are built, so the batch never runs and
// nothing is stored. The two writers outside this file: `import-write.ts` checks each imported row itself, and
// `verbs/fork.ts` copies rows that already passed (its member strips only remove spans). `orb/canon-text-write`
// refuses an insert or a text-column update of the table in any other server file.
// `Pick` refuses a listed name that is not a column, so the shared list cannot name a column the table lacks.
type CappedTextColumn = keyof Pick<typeof messageVariants.$inferSelect, (typeof MESSAGE_TEXT_CAPPED_COLUMNS)[number]>;

/** The one refusal for a text over `MESSAGE_TEXT_MAX_CHARS`, shared by the builders here and the turn engine's
 *  stream stop, so a caller meets the same code and detail whichever one fired. */
export function messageTooLongError(column: CappedTextColumn, chars: number): ChatOperationError {
  return new ChatOperationError(
    CHAT_OP_CODES.messageTooLong,
    `the message ${column} is ${String(chars)} characters; one message holds at most ${String(MESSAGE_TEXT_MAX_CHARS)}`,
    { field: column, chars, limit: MESSAGE_TEXT_MAX_CHARS },
  );
}

function checkedText<T extends string | null>(column: CappedTextColumn, text: T): T {
  if (text !== null && text.length > MESSAGE_TEXT_MAX_CHARS) {
    throw messageTooLongError(column, text.length);
  }
  return text;
}

/** Normalize the complete transformed body to rule 1 above. A caller that hands over a raw equal to the content,
 *  or an empty record, cannot violate the invariant from here. */
function transformedBodyColumns(content: string, rawContent: string | null | undefined, macroFreezes: MacroFreezeRecord | null | undefined): CanonBodyColumns {
  return {
    content: checkedText("content", content),
    rawContent: rawContent === null || rawContent === undefined || rawContent === content ? null : checkedText("rawContent", rawContent),
    macroFreezes: macroFreezes === null || macroFreezes === undefined || macroFreezes.length === 0 ? null : macroFreezes,
  };
}

/** An authored replacement cannot retain provenance describing the previous body. */
function authoredBodyColumns(content: string): CanonBodyColumns {
  return { content: checkedText("content", content), rawContent: null, macroFreezes: null };
}

/** `reasoning_parts` is NULL when there is nothing replayable — an empty list would make the column's "has
 *  replay material" question a lie and costs a row of JSON for nothing (the `metadata` sidecar's posture). */
function reasoningPartsColumn(parts: readonly ChatReasoningPart[] | null | undefined): readonly ChatReasoningPart[] | null {
  return parts === null || parts === undefined || parts.length === 0 ? null : parts;
}

// A JSON list column holds NULL rather than an empty list.
function listColumn<T>(items: readonly T[] | null | undefined): readonly T[] | null {
  return items === null || items === undefined || items.length === 0 ? null : items;
}

/** A continuation's list goes AFTER the base's: the stored reply is both generations joined. For provider items the
 *  base's prose still rests on the results its own tools returned; for logprobs the base's tokens still open the reply.
 *  A continuation that carried none leaves the column as is. */
function continuedList(
  column: typeof messageVariants.providerItems | typeof messageVariants.logprobs,
  items: readonly unknown[] | null | undefined,
): SQL | undefined {
  const added = listColumn(items);
  if (added === null) {
    return undefined;
  }
  return sql`(select json_group_array(json(value)) from (
    select value from json_each(coalesce(${column}, '[]'))
    union all
    select value from json_each(${JSON.stringify(added)})
  ))`;
}

/** Map a variant payload → the `message_variants` insert columns. */
function variantColumns(args: {
  readonly variantId: MessageVariantId;
  readonly messageId: MessageId;
  readonly idx: number;
  readonly now: number;
  readonly variant: CanonVariantInput;
}): typeof messageVariants.$inferInsert {
  return {
    id: args.variantId,
    messageId: args.messageId,
    idx: args.idx,
    ...variantEconomics(args.variant),
    servedModel: args.variant.servedModel ?? null,
    tokenDetails: args.variant.tokenDetails ?? null,
    responseCache: args.variant.responseCache ?? null,
    metadata: args.variant.metadata ?? null,
    maxOutputTokens: args.variant.maxOutputTokens ?? null,
    reasoningEffort: args.variant.reasoningEffort ?? null,
    ...variantReasoning(args.variant),
    costDetails: args.variant.costDetails ?? null,
    reasoningParts: reasoningPartsColumn(args.variant.reasoningParts),
    providerItems: listColumn(args.variant.providerItems),
    logprobs: listColumn(args.variant.logprobs),
    cue: args.variant.cue?.text ?? null,
    cueRole: args.variant.cue?.role ?? null,
    params: args.variant.params ?? null,
    promptSnapshot: args.variant.promptSnapshot ?? null,
    variableDelta: args.variant.variableDelta ?? null,
    toolCalls: args.variant.toolCalls ?? null,
    macroDraws: args.variant.macroDraws ?? null,
    // Raw + freeze provenance — null unless a persist-time transform actually changed bytes / a volatile
    // macro actually froze (the columns' own contract; see schema/chat.ts).
    ...transformedBodyColumns(args.variant.content, args.variant.rawContent, args.variant.macroFreezes),
    createdAt: args.now,
  };
}

/**
 * The 3-step dance as a batch fragment: [insert slot (pointer null), insert variant idx 0, set pointer].
 * The engine concatenates this with the stats-delta statements and commits one `db.batch` — atomic. The
 * statements must execute in this order.
 */
export function insertCanonMessageStatements(db: Db, params: InsertCanonMessageParams): BatchStmt[] {
  return [
    batchStmt(
      db.insert(messages).values({
        id: params.messageId,
        chatId: params.chatId,
        seq: params.seq,
        role: params.role,
        kind: params.kind ?? DEFAULT_MESSAGE_KIND,
        authorUserId: params.authorUserId ?? null,
        characterId: params.characterId ?? null,
        personaId: params.personaId ?? null,
        selectedVariantId: null,
        excludedFromPrompt: params.excludedFromPrompt ?? false,
        // Origin — omitted stays the DB default ('human'/0), so a human/character commit is
        // byte-identical; an automation new-slot turn threads its initiator + cascade depth.
        ...(params.initiator !== undefined ? { initiator: params.initiator } : {}),
        ...(params.automationDepth !== undefined ? { automationDepth: params.automationDepth } : {}),
        createdAt: params.now,
      }),
    ),
    batchStmt(
      db.insert(messageVariants).values(
        variantColumns({
          variantId: params.variantId,
          messageId: params.messageId,
          idx: 0,
          now: params.now,
          variant: params.variant,
        }),
      ),
    ),
    batchStmt(db.update(messages).set({ selectedVariantId: params.variantId }).where(eq(messages.id, params.messageId))),
  ];
}

/** The `message_assets` retaining rows for a message's inline assets (one per structurally placed asset) —
 *  the reference GC and the room render grant honor for every viewer; a body `asset:<id>` ref retains only
 *  for an owner seated in the room.
 *  Committed in the same atomic batch as the message slot + variant. Empty ids ⇒ no statements. */
export function insertMessageAssetStatements(
  db: Db,
  params: {
    readonly rows: readonly {
      readonly id: MessageAssetId;
      readonly messageId: MessageId;
      readonly assetId: AssetId;
    }[];
    /** WHY the links exist (`MESSAGE_ASSET_ORIGINS`) — one origin per call; each writer names its own. */
    readonly origin: MessageAssetOrigin;
    readonly now: number;
  },
): BatchStmt[] {
  return params.rows.map((r) =>
    batchStmt(
      db.insert(messageAssets).values({
        id: r.id,
        messageId: r.messageId,
        assetId: r.assetId,
        origin: params.origin,
        createdAt: params.now,
      }),
    ),
  );
}

/** The pointer flip (`selectVariant` — a zero-copy pointer move to a sibling swipe, never a content copy).
 *  The caller verifies the variant belongs to the slot. */
export function selectActiveVariantStatement(db: Db, messageId: MessageId, variantId: MessageVariantId): BatchStmt {
  return batchStmt(db.update(messages).set({ selectedVariantId: variantId }).where(eq(messages.id, messageId)));
}

/** Append a fresh variant to an existing slot (a swipe/regen reroll — the slot is unchanged, a new
 *  generation is added) at `idx`, and flip the slot's `selectedVariantId` to it. */
export function appendVariantStatements(
  db: Db,
  params: {
    readonly messageId: MessageId;
    readonly variantId: MessageVariantId;
    readonly idx: number;
    readonly now: number;
    readonly variant: CanonVariantInput;
  },
): BatchStmt[] {
  const stmts: BatchStmt[] = [
    batchStmt(
      db.insert(messageVariants).values(
        variantColumns({
          variantId: params.variantId,
          messageId: params.messageId,
          idx: params.idx,
          now: params.now,
          variant: params.variant,
        }),
      ),
    ),
  ];
  stmts.push(selectActiveVariantStatement(db, params.messageId, params.variantId));
  return stmts;
}

// How many head allocations one append may lose before it refuses. Not a contention budget — see
//  {@link commitCanonAppend}'s "IT IS BOUNDED" note; the sibling CAS loop in `verbs/apply-standalone-variable-ops.ts`
//  carries the same number for the same reason.
const MAX_CANON_APPEND_ATTEMPTS = 8;

/**
 * Commit an APPEND at the canon head, re-allocating the seq if another writer took it first — the ONE home
 * for the head-allocation retry.
 *
 * WHY IT EXISTS: `messages.seq` is allocated by reading the current head and adding one, and `(chat_id, seq)`
 * is UNIQUE. Two appends that read the same head therefore both aim at the same slot and one of them trips
 * the constraint — a real interleaving, since the narrator post and the image post are both driven by
 * fire-and-forget callers (automation dispatch, the plugin bridge, rpg's turn ops and checkpoint restore).
 * The image path carried this retry and the narrator path did not, so the same race lost a whole message on
 * one side and was invisible on the other; one home is what keeps them from disagreeing again.
 *
 * `build` is called ONCE PER ATTEMPT with the allocated seq and mints the attempt's own ids: a retry must
 * discard the whole attempted allocation (ids included) rather than re-aim the same row, and it must never
 * re-run whatever produced the CONTENT — by here that work is done and, for a generated image, already paid
 * for. The retry is narrow on purpose: a UNIQUE violation is only treated as a lost race when the head has
 * actually reached the seq this attempt aimed at, so an unrelated unique failure (a duplicate message id)
 * stays loud instead of spinning.
 *
 * IT IS BOUNDED, and the bound is not a contention budget. Every loss means a sibling
 * COMMITTED, so a chat busy enough to lose twice is still making progress; losing {@link
 * MAX_CANON_APPEND_ATTEMPTS} times in a row is a defect somewhere else — a caller re-aiming at a fixed seq,
 * a head advancing faster than any writer can land — and an unbounded retry answers that by spinning until
 * the process dies rather than saying so. Same posture, same shape as the standalone variable plane's CAS
 * loop (`verbs/apply-standalone-variable-ops.ts`), so the two cannot drift into disagreeing about it.
 */
export async function commitCanonAppend<T>(
  db: Db,
  claim: RoomClaim,
  build: (seq: number) => { readonly statements: readonly BatchStmt[]; readonly result: T },
): Promise<T> {
  return await retryLostCanonHead(db, claim, async (seq) => {
    const { statements, result } = build(seq);
    await db.batch(batchMany(statements));
    return result;
  });
}

/**
 * The head-allocation retry itself, for an append whose commit carries more than a plain batch (the retained-canon
 * stats fence). `attempt` is called with the allocated seq and must build its statements and ids afresh; it is
 * re-called only when it fails on a UNIQUE violation the canon head explains (a sibling took this seq). Any other
 * failure, including a UNIQUE violation the head does NOT explain, propagates, so a caller bug stays loud. Both append
 * doors take the room's claim, because an append is canon the claim's stats replay must not already have counted.
 */
export async function retryLostCanonHead<T>(db: Db, claim: RoomClaim, attempt: (seq: number) => Promise<T>): Promise<T> {
  const { chatId } = claim;
  for (let tries = 0; tries < MAX_CANON_APPEND_ATTEMPTS; tries += 1) {
    const seq = (await loadMaxMessageSeq(db, chatId)) + 1;
    try {
      return await attempt(seq);
    } catch (err) {
      // CLASSIFIED, never swallowed: the only error consumed here is a UNIQUE violation the canon head itself
      // explains (another append reached this seq); the loop re-allocates. Everything else rethrows unchanged.
      if (isConstraintViolation(err)?.kind === "unique" && (await loadMaxMessageSeq(db, chatId)) >= seq) {
        continue;
      }
      throw err;
    }
  }
  throw new ChatOperationError(
    CHAT_OP_CODES.canonAppendContended,
    `chat ${chatId}: a canon append lost the head allocation ${MAX_CANON_APPEND_ATTEMPTS} times`,
  );
}

/** Rebase transcript-only flags against the current row in the same atomic continuation UPDATE. */
function continuedToolState(records: readonly ToolCallRecord[]): SQL {
  return sql`(
    with current_calls as (
      select current.value,
        coalesce(json_extract(current.value, '$.callOrdinal'),
          (select coalesce(max(json_extract(prior.value, '$.callOrdinal')) + 1, 0)
            from json_each(coalesce(${messageVariants.toolCalls}, '[]')) prior
            where json_extract(prior.value, '$.turnId') is json_extract(current.value, '$.turnId'))
          + (select count(*) from json_each(coalesce(${messageVariants.toolCalls}, '[]')) prior
            where json_extract(prior.value, '$.turnId') is json_extract(current.value, '$.turnId')
              and json_extract(prior.value, '$.callOrdinal') is null
              and cast(prior.key as integer) < cast(current.key as integer))) as ordinal
      from json_each(coalesce(${messageVariants.toolCalls}, '[]')) current
    )
    select json_group_array(json(json_patch(incoming.value, coalesce((
      select json_object(
        'hidden', json(case json_type(current.value, '$.hidden') when 'true' then 'true' when 'false' then 'false' else 'null' end),
        'deleted', json(case json_type(current.value, '$.deleted') when 'true' then 'true' when 'false' then 'false' else 'null' end))
      from current_calls current
      where json_extract(current.value, '$.toolCallId') = json_extract(incoming.value, '$.toolCallId')
        and json_extract(current.value, '$.turnId') is json_extract(incoming.value, '$.turnId')
        and current.ordinal = coalesce(json_extract(incoming.value, '$.callOrdinal'), cast(incoming.key as integer))
    ), '{}')))) from json_each(${JSON.stringify(records)}) incoming
  )`;
}

function continuedMetadata(metadata: VariantMetadata | null | undefined): VariantMetadata | SQL | null {
  const snapshot = metadata?.continuationTools;
  return snapshot === undefined
    ? (metadata ?? null)
    : sql`json_set(${JSON.stringify(metadata)},
    '$.continuationTools.undone', json('false'),
    '$.continuationTools.before', json(${continuedToolState(snapshot.before)}),
    '$.continuationTools.after', json(${continuedToolState(snapshot.after)}))`;
}

/**
 * Continue-in-place: extend an existing variant's content + record the undo snapshot. One update of the
 * slot's selected variant — `content`/`reasoning`/economics become the new generation; `preContinue*`
 * snapshots the pre-continuation state (what `undoContinue` restores) and `lastContinuation*` records the
 * appended continuation (what `revertContinue` re-applies). `idx`/`createdAt` are untouched.
 */
export function continueVariantStatements(
  db: Db,
  params: {
    readonly variantId: MessageVariantId;
    /** The NEW full variant (merged content + the continuation's economics). */
    readonly variant: CanonVariantInput;
    readonly preContinueContent: string;
    readonly preContinueReasoning: string | null;
    readonly lastContinuationContent: string;
    readonly lastContinuationReasoning: string | null;
  },
): BatchStmt[] {
  return [
    batchStmt(
      db
        .update(messageVariants)
        .set({
          // A continue re-generates: `variantEconomics` re-stamps the gen window to the continuation's.
          ...variantEconomics(params.variant),
          servedModel: params.variant.servedModel ?? null,
          tokenDetails: params.variant.tokenDetails ?? null,
          responseCache: params.variant.responseCache ?? null,
          // The continuation's `tokensOut`/`costUsd` land above, so the effort it applied, its reasoning share
          // and its cost breakdown follow — a stale `costDetails` beside a fresh `costUsd` would contradict
          // itself (B1/B5/B8). `maxOutputTokens` stays insert-only as before.
          reasoningEffort: params.variant.reasoningEffort ?? null,
          ...variantReasoning(params.variant),
          costDetails: params.variant.costDetails ?? null,
          // The `reasoning_duration` sidecar re-stamps to the continuation's own window, mirroring
          // `genStartedAt`/`genFinishedAt` above: the engine's continue stats delta adds the continuation's
          // reasoning window and subtracts the base's (docs/work/0146), so the row must hold that same
          // continuation-only value or a `reconcileStats` rebuild reads the stale base window forever.
          metadata: continuedMetadata(params.variant.metadata),
          // The continuation's own reasoning blocks replace the base's: only the LAST generation's signed blocks
          // are replayable on the next leg (the rendered `reasoning` text, by contrast, is COMBINED above).
          reasoningParts: reasoningPartsColumn(params.variant.reasoningParts),
          providerItems: continuedList(messageVariants.providerItems, params.variant.providerItems),
          logprobs: continuedList(messageVariants.logprobs, params.variant.logprobs),
          params: params.variant.params ?? null,
          promptSnapshot: params.variant.promptSnapshot ?? null,
          // A continue re-runs assembly, so its op-log replaces this variant's delta.
          variableDelta: params.variant.variableDelta ?? null,
          toolCalls: params.variant.toolCalls === undefined || params.variant.toolCalls === null ? null : continuedToolState(params.variant.toolCalls),
          // A continue replays the slot's frozen draws (threaded via the prep) — re-stamp the identical record.
          macroDraws: params.variant.macroDraws ?? null,
          // The merged body is not what this variant's freeze produced (a frozen greeting is continuable), so
          // its provenance is dropped rather than left describing a bake these bytes no longer contain.
          ...authoredBodyColumns(params.variant.content),
          preContinueContent: checkedText("preContinueContent", params.preContinueContent),
          preContinueReasoning: checkedText("preContinueReasoning", params.preContinueReasoning),
          lastContinuationContent: checkedText("lastContinuationContent", params.lastContinuationContent),
          lastContinuationReasoning: checkedText("lastContinuationReasoning", params.lastContinuationReasoning),
        })
        .where(eq(messageVariants.id, params.variantId)),
    ),
  ];
}

/**
 * The COMMIT-TIME VOLATILE FREEZE applied to an ALREADY-PERSISTED variant (D129-F) — today the greeting
 * first-user-turn bake (`freezeGreetingVolatiles`). Distinct from {@link setVariantContentStatement} (the
 * continue undo/redo content swap) because a freeze is not a content edit: it rewrites `content` AND records
 * the provenance that makes the rewrite reversible — the pre-freeze body in `raw_content` and the occurrences
 * it baked in `macro_freezes`, through the same NULL convention every fresh insert obeys. `reasoning` and the
 * economics columns are untouched: nothing generated here.
 */
export function freezeVariantContentStatement(
  db: Db,
  params: {
    readonly variantId: MessageVariantId;
    /** The post-freeze body (what every consumer now reads). */
    readonly content: string;
    /** The body as it stood BEFORE this bake. */
    readonly rawContent: string;
    readonly macroFreezes: MacroFreezeRecord;
  },
): BatchStmt {
  return batchStmt(
    db
      .update(messageVariants)
      .set({
        ...transformedBodyColumns(params.content, params.rawContent, params.macroFreezes),
      })
      .where(eq(messageVariants.id, params.variantId)),
  );
}

/** Set a variant's `content`/`reasoning` directly (the `undoContinue`/`revertContinue` restore — a
 *  pointer-free content and active-tool swap from the `preContinue*`/`lastContinuation*` snapshot). Explicit
 *  phase survives equal projected bodies. The economics/snapshot
 *  columns are untouched so a restore is reversible by its twin — but the freeze provenance is NOT, because
 *  the snapshot it restores is a continue-era body this variant's raw never produced. (The continue that
 *  created those snapshots already cleared it; this keeps the pair honest if the order ever changes.) The token
 *  logprobs are cleared too: they score the joined body, and neither half's share can be split back out of them. */
export function setVariantContentStatement(
  db: Db,
  variantId: MessageVariantId,
  params: { readonly content: string; readonly reasoning: string | null; readonly undoContinuation?: boolean },
): BatchStmt {
  const { content, reasoning, undoContinuation } = params;
  return batchStmt(
    db
      .update(messageVariants)
      .set({
        ...authoredBodyColumns(content),
        reasoning: checkedText("reasoning", reasoning),
        logprobs: null,
        ...(undoContinuation === undefined
          ? {}
          : {
              metadata: sql`case when json_type(${messageVariants.metadata}, '$.continuationTools') = 'object'
            then json_set(${messageVariants.metadata}, '$.continuationTools.undone', json(${undoContinuation ? "true" : "false"})) else ${messageVariants.metadata} end`,
              toolCalls: sql`case when json_type(${messageVariants.metadata}, '$.continuationTools') = 'object'
            then json_extract(${messageVariants.metadata}, ${undoContinuation ? "$.continuationTools.before" : "$.continuationTools.after"}) else ${messageVariants.toolCalls} end`,
            }),
      })
      .where(eq(messageVariants.id, variantId)),
  );
}

/** Refuse a stale body/tool snapshot or withdrawn caller before restoration and its canon bump can commit. */
export function prepareContinueRestore(
  db: Db,
  args: {
    readonly chatId: ChatId;
    readonly messageId: MessageId;
    readonly userId: UserId;
    readonly role: ParticipantRole;
    readonly snapshot: ContinueSnapshot;
    readonly restored: Parameters<typeof setVariantContentStatement>[2];
    readonly now: number;
  },
): ContinueRestorePlan {
  const { chatId, messageId, userId, role, snapshot, restored, now } = args;
  const selection = sql`select ${messages.chatId} from ${messages}
    inner join ${messageVariants} on ${messageVariants.id} = ${messages.selectedVariantId}
    where ${messages.chatId} = ${chatId} and ${messages.id} = ${messageId}
      and ${messages.selectedVariantId} = ${snapshot.variantId} and ${messageVariants.messageId} = ${messageId}
      and ${messageVariants.content} = ${snapshot.content} and ${messageVariants.reasoning} is ${snapshot.reasoning}
      and ${messageVariants.preContinueContent} is ${snapshot.preContinueContent}
      and ${messageVariants.preContinueReasoning} is ${snapshot.preContinueReasoning}
      and ${messageVariants.lastContinuationContent} is ${snapshot.lastContinuationContent}
      and ${messageVariants.lastContinuationReasoning} is ${snapshot.lastContinuationReasoning}
      and ${messageVariants.metadata} is ${snapshot.rawMetadata} and ${messageVariants.toolCalls} is ${snapshot.rawToolCalls}
      and exists (select 1 from ${chatParticipants}
        where ${chatParticipants.chatId} = ${chatId} and ${chatParticipants.userId} = ${userId}
          and ${chatParticipants.leftSeq} is null and ${inArray(chatParticipants.role, sameStandingRoles(role))})`;
  return {
    selection,
    statements: [retainedChatFenceStatement(db, selection, now), setVariantContentStatement(db, snapshot.variantId, restored)],
  };
}

/** Merge a base + a continuation text/reasoning (continue/revert): null only when both are null, else the
 *  concatenation. One home (engine + verbs both fold continue state through this). */
export function combineReasoning(base: string | null, addition: string | null): string | null {
  if (base === null && addition === null) {
    return null;
  }
  return (base ?? "") + (addition ?? "");
}

/** Edit the selected variant's content in place (`editMessage`; the edit mutates the variant, never
 *  doubles content) and write the `messages.editedAt` the caller passes: `now` for an edit, the row's existing stamp
 *  for a step that is not one. Two statements (variant + slot).
 *
 *  The edited body is AUTHORED, not transformed, so the freeze provenance is cleared: keeping it would leave a
 *  `macro_freezes` record describing a bake the new bytes may not contain, and — in the case that first
 *  exposed this — an edit that types the raw text back in would leave `raw_content` non-null and equal to
 *  `content`, which is the one shape rule 1 forbids. */
export function editMessageContentStatements(
  db: Db,
  params: {
    readonly messageId: MessageId;
    readonly variantId: MessageVariantId;
    readonly content: string;
    /** The row's edit stamp after the write: `now` for an edit, the stamp it already held for a step that is not one. */
    readonly editedAt: number | null;
    readonly toolCalls: readonly ToolCallRecord[];
  },
): BatchStmt[] {
  return [
    batchStmt(
      db
        .update(messageVariants)
        .set({
          ...authoredBodyColumns(params.content),
          toolCalls: params.toolCalls.map(({ textOffset: _offset, exchangeTextEnd: _end, ...record }) => record),
          metadata: sql`json_remove(coalesce(${messageVariants.metadata}, '{}'), '$.continuationTools')`,
          // A hand-authored body is no longer evidence of what a connection generated. Keep the immutable
          // provider/model snapshot for context, but clear the FK and mark the connection record absent.
          connectionId: null,
          connectionAttributionProvenance: "unrecorded",
          // The scored tokens were the generated body's; the authored one has none.
          logprobs: null,
        })
        .where(eq(messageVariants.id, params.variantId)),
    ),
    batchStmt(db.update(messages).set({ editedAt: params.editedAt }).where(eq(messages.id, params.messageId))),
  ];
}

/** Set the selected variant's reasoning (`editReasoning` writes text, `clearReasoning` writes null) and
 *  stamp `messages.editedAt`. The content is untouched. */
export function editReasoningStatements(
  db: Db,
  params: {
    readonly messageId: MessageId;
    readonly variantId: MessageVariantId;
    readonly reasoning: string | null;
    readonly editedAt: number;
  },
): BatchStmt[] {
  return [
    batchStmt(
      db
        .update(messageVariants)
        .set({ reasoning: checkedText("reasoning", params.reasoning) })
        .where(eq(messageVariants.id, params.variantId)),
    ),
    batchStmt(db.update(messages).set({ editedAt: params.editedAt }).where(eq(messages.id, params.messageId))),
  ];
}

/** Toggle a slot's `excludedFromPrompt` (`setMessageHidden`; the row survives, held out of assembly). A
 *  pure slot-flag write, scoped to the claimed room. */
export function setMessageHiddenStatement(db: Db, claim: RoomClaim, messageId: MessageId, hidden: boolean): BatchStmt {
  return batchStmt(
    db
      .update(messages)
      .set({ excludedFromPrompt: hidden })
      .where(and(eq(messages.id, messageId), eq(messages.chatId, claim.chatId))),
  );
}

/** Current membership/selection and the exact read snapshot fence the whole-record replacement. */
export function editToolCallsCasStatement(
  db: Db,
  claim: RoomClaim,
  args: {
    readonly userId: UserId;
    readonly hostRoles: readonly ParticipantRole[];
    readonly messageId: MessageId;
    readonly variantId: MessageVariantId;
    readonly records: readonly ToolCallRecord[];
    readonly metadata: VariantMetadata;
    readonly expectedContent: string;
    readonly expectedToolCalls: string | null;
    readonly expectedMetadata: string | null;
  },
): AwaitableBatchStmt<Pick<typeof messageVariants.$inferSelect, "id">[]> {
  const admittedSelection = db
    .select({ one: sql`1` })
    .from(messages)
    .innerJoin(chatParticipants, and(eq(chatParticipants.chatId, messages.chatId), eq(chatParticipants.userId, args.userId), isNull(chatParticipants.leftSeq)))
    .where(
      and(
        eq(messages.id, args.messageId),
        eq(messages.chatId, claim.chatId),
        eq(messages.selectedVariantId, args.variantId),
        or(eq(messages.authorUserId, args.userId), inArray(chatParticipants.role, args.hostRoles)),
      ),
    );
  return db
    .update(messageVariants)
    .set({ toolCalls: args.records, metadata: args.metadata })
    .where(
      and(
        eq(messageVariants.id, args.variantId),
        eq(messageVariants.messageId, args.messageId),
        eq(messageVariants.content, args.expectedContent),
        sql`${messageVariants.toolCalls} is ${args.expectedToolCalls}`,
        sql`${messageVariants.metadata} is ${args.expectedMetadata}`,
        exists(admittedSelection),
      ),
    )
    .returning({ id: messageVariants.id });
}

/** Delete a set of slots (`deleteMessages`; message_variants cascade on the slot delete). Scoped to the
 *  claimed room so a stray foreign id can never delete another room's row. */
export function deleteMessagesStatement(db: Db, claim: RoomClaim, messageIds: readonly MessageId[]): BatchStmt {
  return batchStmt(db.delete(messages).where(and(eq(messages.chatId, claim.chatId), inArray(messages.id, [...messageIds]))));
}

/** The `reattributeMessages` gate as a retained-fence term: `characterId` holds a present character seat of `chatId`
 *  when the batch that stamps it runs. */
export function presentCharacterSeatFence(chatId: ChatId, characterId: CharacterId): SQL {
  return sql`exists (select 1 from ${chatParticipants}
    where ${chatParticipants.chatId} = ${chatId} and ${chatParticipants.kind} = 'character'
      and ${chatParticipants.characterId} = ${characterId} and ${chatParticipants.leftSeq} is null)`;
}

/** Re-stamp a set of slots' `characterId` attribution (`reattributeMessages`, whose fence holds the seat gate).
 *  Scoped to `chatId`. */
export function reattributeMessagesStatement(db: Db, chatId: ChatId, messageIds: readonly MessageId[], characterId: CharacterId): BatchStmt {
  return batchStmt(
    db
      .update(messages)
      .set({ characterId })
      .where(and(eq(messages.chatId, chatId), inArray(messages.id, [...messageIds]))),
  );
}

/** Re-stamp EVERY slot in this chat authored by `fromCharacterId` onto `toCharacterId` — the host-handoff
 *  COPY's canon arm. Not a re-voicing: the copy IS the same character, and the
 *  point is that the transferred room's history stops depending on a card the departed host still owns.
 *  Without it the old host's `characters` DELETE would SET NULL every one of those slots (schema/chat.ts —
 *  the deliberate all-NULL-tolerant attribution CHECK) and the room's transcript would lose its speakers.
 *
 *  Id-set-free by design (the `reattributeMessages` twin takes explicit slot ids because a host is picking
 *  rows; this takes the WHOLE chat because the identity moved). Scoped to `chatId` — an identical card seated
 *  in another room is never touched, and the caller has already proven this room's authority. The attribution
 *  CHECK is unaffected: a `characterId` swap leaves the row's assistant-ness exactly as it was. */
export function restampChatCharacterStatement(db: Db, chatId: ChatId, fromCharacterId: CharacterId, toCharacterId: CharacterId): BatchStmt {
  return batchStmt(
    db
      .update(messages)
      .set({ characterId: toCharacterId })
      .where(and(eq(messages.chatId, chatId), eq(messages.characterId, fromCharacterId))),
  );
}

/** Re-stamp a set of slots' `personaId` (the authoring-persona / `{{user}}` axis — `reattributePersona`;
 *  author-or-host per row). Scoped to the claimed room AND `role = 'user'` — an assistant/system row is never
 *  re-stamped even if its id slips into the set. */
export function reattributePersonaStatement(db: Db, claim: RoomClaim, messageIds: readonly MessageId[], personaId: PersonaId): BatchStmt {
  return batchStmt(
    db
      .update(messages)
      .set({ personaId })
      .where(and(eq(messages.chatId, claim.chatId), inArray(messages.id, [...messageIds]), eq(messages.role, "user"))),
  );
}

/** Shift every slot in `[lo, hi]` (inclusive) by a uniform `by` (the `moveMessage` re-sequence phase 1) —
 *  parks the affected range above the canon head before the per-row final stamp (phase 2 =
 *  {@link setMessageSeqStatement}), so a contiguous reorder never transiently violates the seq unique. */
export function shiftSeqRangeStatement(
  db: Db,
  claim: RoomClaim,
  params: {
    readonly lo: number;
    readonly hi: number;
    readonly by: number;
  },
): BatchStmt {
  return batchStmt(
    db
      .update(messages)
      .set({ seq: sql`${messages.seq} + ${params.by}` })
      .where(and(eq(messages.chatId, claim.chatId), gte(messages.seq, params.lo), lte(messages.seq, params.hi))),
  );
}

/** Stamp one slot's final `seq` by id (the `moveMessage` re-sequence phase 2), scoped to the claimed room. */
export function setMessageSeqStatement(db: Db, claim: RoomClaim, messageId: MessageId, seq: number): BatchStmt {
  return batchStmt(
    db
      .update(messages)
      .set({ seq })
      .where(and(eq(messages.id, messageId), eq(messages.chatId, claim.chatId))),
  );
}

/**
 * Reconstruct the `MessageView` for a freshly-committed message (variantCount 1, the just-inserted variant
 * selected at idx 0) without a re-read — byte-for-byte what `loadCanonHistory` would return for this slot.
 */
export function buildCommittedMessageView(params: InsertCanonMessageParams): MessageView {
  const metadata = parseVariantMetadata(params.variant.metadata);
  const economics = variantEconomics(params.variant);
  return {
    id: params.messageId,
    chatId: params.chatId,
    seq: params.seq,
    role: params.role,
    kind: params.kind ?? DEFAULT_MESSAGE_KIND,
    authorUserId: params.authorUserId ?? null,
    characterId: params.characterId ?? null,
    personaId: params.personaId ?? null,
    excludedFromPrompt: params.excludedFromPrompt ?? false,
    createdAt: params.now,
    editedAt: null,
    selectedVariantId: params.variantId,
    selectedVariantIdx: 0,
    variantCount: 1,
    // A freshly-committed variant has never been continued — its D26 snapshot columns are null.
    hasContinuation: false,
    ...variantRunFactsOf(metadata),
    modalitySplit: modalitySplitOf(params.variant.tokenDetails ?? null),
    unpricedReason: unpricedReasonOf(costUsageOf(economics.costUsd, economics.costProvenance, params.variant.costDetails ?? null).costDetails),
    reasoningRedacted: metadata[VARIANT_METADATA_REASONING_REDACTED_KEY] === true,
    rateLimit: metadata[VARIANT_METADATA_RATE_LIMIT_KEY] ?? null,
    ...economics,
    hasGeneratedVariant: economics.genStartedAt !== null || economics.genFinishedAt !== null,
    // The freshly-committed view's tool exchanges — the read seam's `[]`-default (never null) for the
    // client's tool read surface; a non-tool turn commits an empty array (D48).
    toolCalls: params.variant.toolCalls ?? [],
    ...variantWordCutsOf(metadata),
  };
}
