// domain/chat/verbs/fork — `forkChat`: a fork is a deep copy into a new membership-scoped chat; the only
// link is `chats.parentChatId`, no shared rows. FORK GATE: the HOST may fork any
// room, and a non-host may fork ONLY a solo room (they are the sole present human) — a non-host in a
// MULTI-HUMAN room is refused (the member→host laundering case). A host who wants a member to fork a
// multi-human room transfers the room via `acceptHostHandoff` first. The forker becomes the new chat's host
// (a fork grants no parent membership). Every copied row gets a fresh id, and the slot's `selectedVariantId`
// pointer is remapped to the copied variant. The whole copy commits in one atomic `db.batch`.
//
// THE ROW COPIES ARE ALLOW-LISTS, KEPT TOTAL BY `tsc`: `forkVariantValues`/`forkSlotValues` name
// every `message_variants` / `messages` column and return `Required<…$inferInsert>`, so a column added to
// either table is a MISSING PROPERTY and fails the build until its author classifies it. They replaced a
// `...row` spread minus a hand-maintained deny-list — a shape that defaults a NEW column to COPIED, which is
// backwards at a member→host trust boundary and had already let three columns through (`promptSnapshot`;
// `rawContent`/`macroFreezes`, added by the identity spine). The classification law
// lives on `forkVariantValues`: a column readable ONLY through a HOST-GATED surface does not survive the fork.
//
// Copied: the chat row's behavior (title/metadata/anchor/variables/user-macro picks), the character roster the forker owns
// (an owner forking their own chat keeps all), the canon (whole, even a dropped character's prior lines),
// each copied slot's asset links that its copied bodies still cite, the injections, the memory strikes re-keyed onto
// the fork's own block grid wherever their span overlaps the copied canon (`ChatContext.memoryStrikes.forkStrikes`). Reset:
// `parentChatId`/`forkedAt`/timestamps/`starred`/`archived`; the host becomes the forker. Other human participants are NOT copied (a fresh `chat_participants` insert is invite/host-action
// only). The compaction checkpoint copies only when covered by the fork point, else reset to null — and under
// a floor the variable delta LOG collapses the same way, into ONE synthetic baseline batch
// (`buildForkStandaloneDeltas`, D79).

import type { ChatMetadata, HistoryFloorSeq, StandaloneVariableDelta, VariantMetadata } from "@orb/contracts/chat";
import {
  memberToolCalls,
  NO_HISTORY_FLOOR,
  parseVariantMetadata,
  VARIANT_METADATA_OUTPUT_CAP_KEY,
  VARIANT_METADATA_RATE_LIMIT_KEY,
  VARIANT_METADATA_REASONING_MS_KEY,
  VARIANT_METADATA_REASONING_REDACTED_KEY,
  VARIANT_METADATA_SYSTEM_FINGERPRINT_KEY,
  VARIANT_METADATA_TOKEN_COUNT_KEY,
  variableDeltaSchema,
} from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import type { Db } from "@orb/db";
import { chatInjections, chatParticipants, chats, messageAssets, messages, messageVariants } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { batchMany, batchStmt, isConstraintViolation } from "@orb/db/query";
import { assetIdsInContent, stripHiddenSpans } from "@orb/kit/content";
import type { AssetId, CharacterId, ChatId, MessageAssetId, MessageId, MessageVariantId, UserId } from "@orb/kit/ids";
import type { VarOp } from "@orb/kit/macro";
import { eq } from "drizzle-orm";
import { getLog } from "#foundation/observability";
import type { ChatContext, ChatServiceDeps, LoadParticipantViewsOp } from "../contract/context.ts";
import { CHAT_OP_CODES, ChatNotFoundError, ChatOperationError } from "../contract/errors.ts";
import type { ForkChatParams } from "../contract/params.ts";
import type { ParticipantRow } from "../contract/participant-row.ts";
import type { ForkData } from "../contract/results.ts";
import type { ChatService } from "../contract/service.ts";
import { requireParticipant } from "../guard.ts";
import { resolveAnchor } from "../persistence/anchor.ts";
import { carriesAssetBackground, guardedChatId } from "../persistence/background-write.ts";
import { loadChatIdentityProducer } from "../persistence/identity.ts";
import { loadMessageAssetLinks } from "../persistence/message-asset-links.ts";
import { loadParticipants } from "../persistence/participants-read.ts";
import {
  loadChatInjections,
  loadChatRow,
  loadMessageSlots,
  loadStoredUserMacroValues,
  loadStoredVariables,
  loadVariableDeltas,
  loadVariantsByMessageIds,
} from "../persistence/queries.ts";
import { seatableCharacterIds } from "../persistence/seat-characters.ts";
import { permitsHost } from "../substrate/auth/index.ts";
import { toChatDetail } from "../substrate/chat-detail.ts";
import { continuationToolsAreUndone } from "../substrate/content-signatures.ts";
import { viewerReadsHidden } from "../substrate/member-visibility.ts";
import { classifyParticipant } from "../substrate/participant-actor.ts";
import { foldChain } from "../substrate/runtime-variables.ts";
import { appendStatsDeltas, canonMessageDelta, chatCreatedDelta, seatChatDelta, swipeVariantDelta } from "../substrate/stats-delta.ts";
import { resolveViewerOwnedCharacterIds } from "../substrate/viewer-gallery.ts";

/** The collaborators not on `ChatContext`. `emit` is the chat bus; `loadParticipantViews` resolves the
 *  roster read-model for the returned `ChatDetailData`. */
interface ForkDeps {
  readonly emit: ChatServiceDeps["emit"];
  readonly loadParticipantViews: LoadParticipantViewsOp;
}

/** The fork slice of `ChatService` this grouped file owns. */
type ForkVerbs = Pick<ChatService, "forkChat">;

/** A present character roster row with its `characterId` narrowed non-null. */
type CharacterSeatRow = ParticipantRow & {
  readonly characterId: CharacterId;
};

/** The per-forker copy verdict, resolved ONCE at the verb and threaded to every row projector.
 *  `stripHidden` = the forker is a NON-HOST of the SOURCE room (§3.6 — they never held the host plane);
 *  `stripReasoning` = that AND the source game is deception-active. Both `false` for a host forker. */
interface ForkCopyPosture {
  readonly stripHidden: boolean;
  readonly stripReasoning: boolean;
}

function forkVariantMetadata(metadata: VariantMetadata | null, posture: ForkCopyPosture, afterContent: string, currentContent: string): VariantMetadata | null {
  const stripHostPlane = posture.stripHidden;
  if (!stripHostPlane || metadata === null) {
    return metadata;
  }
  const parsed = parseVariantMetadata(metadata);
  const snapshot = parsed.continuationTools;
  // Classify embedded data as well as columns: snapshot prose follows the member strip, signatures never copy.
  const visible = {
    [VARIANT_METADATA_REASONING_MS_KEY]: parsed[VARIANT_METADATA_REASONING_MS_KEY],
    [VARIANT_METADATA_TOKEN_COUNT_KEY]: parsed[VARIANT_METADATA_TOKEN_COUNT_KEY],
    [VARIANT_METADATA_SYSTEM_FINGERPRINT_KEY]: parsed[VARIANT_METADATA_SYSTEM_FINGERPRINT_KEY],
    // The rate-limit state describes the source host's connection, which the forker never held.
    [VARIANT_METADATA_RATE_LIMIT_KEY]: undefined,
    // The redacted mark is the reasoning channel's own existence: it goes wherever the reasoning text goes.
    [VARIANT_METADATA_REASONING_REDACTED_KEY]: posture.stripReasoning ? undefined : parsed[VARIANT_METADATA_REASONING_REDACTED_KEY],
    // The cap fact describes the copied reply itself, like the provider bag that carries the runtime's own.
    [VARIANT_METADATA_OUTPUT_CAP_KEY]: parsed[VARIANT_METADATA_OUTPUT_CAP_KEY],
    systemTokens: parsed.systemTokens,
    providerMetadata: parsed.providerMetadata,
    usageLegs: parsed.usageLegs,
    // A citation list describes the copied reply's own text and holds no host material, like the usage legs
    // and provider bag beside it.
    sources: parsed.sources,
    // The phrases the ban cut are the source host's preset text, read only through the host's wire record.
    wordCuts: undefined,
    contentSignatures: undefined,
    continuationTools:
      snapshot === undefined
        ? undefined
        : {
            beforeContent: stripHiddenSpans(snapshot.beforeContent).content,
            before: memberToolCalls(snapshot.before, snapshot.beforeContent),
            after: memberToolCalls(snapshot.after, afterContent),
            undone: continuationToolsAreUndone(snapshot, currentContent),
          },
    importResidue: parsed.importResidue,
  } satisfies Required<VariantMetadata>;
  return Object.values(visible).every((value) => value === undefined) ? null : visible;
}

/** THE COPY IS AN ALLOW-LIST, AND `tsc` KEEPS IT TOTAL. This function names EVERY `message_variants` column and is typed
 *  `Required<…$inferInsert>`, so a column ADDED to the table is a MISSING PROPERTY here and fails `tsc` until
 *  its author classifies it. The predecessor spread `...variant` and then subtracted a hand-maintained list of
 *  host-plane fields; that shape defaults a NEW column to COPIED, which is exactly backwards at a
 *  member→host trust boundary — `promptSnapshot` had to be retro-fitted once, and
 *  `rawContent`/`macroFreezes` rode in unclassified the moment the identity spine added them.
 *
 *  THE CLASSIFICATION LAW (one line, so a future column is decidable without re-deriving §3.6): a column
 *  readable ONLY through a HOST-GATED surface does not survive the member→host fork. A non-host forker
 *  becomes HOST of the copy, so anything the source room withheld from them as a member must not be
 *  recoverable through the fork's own host reads. Everything a MEMBER could already read in the source room
 *  copies verbatim — the fork grants them nothing new.
 *
 *  The four classes below are the whole vocabulary: REMAPPED (fresh id / id-map pointer) · MEMBER-PROJECTED
 *  (body/reasoning prose the §3.6 strips transform) · HOST-PLANE (dropped for a non-host forker) · COPIED
 *  (already member-readable in the source room). */
function forkVariantValues(args: {
  readonly variant: typeof messageVariants.$inferSelect;
  readonly newId: MessageVariantId;
  readonly newMessageId: MessageId;
  readonly newBoundaryId: MessageId | null;
  readonly posture: ForkCopyPosture;
}): Required<typeof messageVariants.$inferInsert> {
  const { variant, posture } = args;
  // §3.6 strip for a non-host forker: the live `content` AND the continue-snapshot BODY twins
  // (`preContinueContent`/`lastContinuationContent`) all carry body prose — undo/revert on the fork would
  // otherwise reconstruct a lie's truth from the snapshot. `stripBody` is identity when nothing is hidden / the
  // field is null.
  const stripBody = (s: string | null): string | null => (posture.stripHidden && s !== null ? stripHiddenSpans(s).content : s);
  // The addition is a fragment of the body, so its member bytes are what the commit strip of the whole body adds.
  const stripAddition = (s: string | null): string | null => {
    if (!posture.stripHidden || s === null) {
      return s;
    }
    const before = variant.preContinueContent ?? "";
    return stripHiddenSpans(before + s).content.slice(stripHiddenSpans(before).content.length);
  };
  // P3 §3.6: on a DECEPTION-active source, a non-host forker also loses the REASONING channel (the live
  // `reasoning` + its continue-snapshot twins) — a deceptive model may spell a lie's truth in its thinking, and
  // the forker becomes HOST of the copy, so an unstripped reasoning twin would launder that leak past the
  // member→host transition. `nullReasoning` clears the field when the source game is deception-active.
  const nullReasoning = (s: string | null): string | null => (posture.stripReasoning ? null : s);
  // The HOST-PLANE arm of the member→host laundering boundary: `null` for a NON-HOST forker, verbatim for a
  // host (who already reads every byte). `stripHidden` is the whole verdict — a host is never floor-clamped
  // (`resolveHistoryFloorSeq` F2), so a clamped forker is necessarily a non-host and the one flag covers both
  // the hidden-span leak and the D16 pre-floor-history leak.
  const hostPlane = <T>(value: T): T | null => (posture.stripHidden ? null : value);
  const snapshot = parseVariantMetadata(variant.metadata).continuationTools;
  const afterToolContent =
    snapshot !== undefined && variant.lastContinuationContent !== null ? snapshot.beforeContent + variant.lastContinuationContent : variant.content;
  const activeBefore = snapshot !== undefined && continuationToolsAreUndone(snapshot, variant.content);
  const snapshotTools = activeBefore ? snapshot.before : snapshot?.after;
  const activeTools = snapshotTools ?? variant.toolCalls;
  return {
    // ── REMAPPED — identity + the cross-slot pointer ────────────────────────────────────────────────────
    id: args.newId,
    messageId: args.newMessageId,
    // The fit-pass boundary references another slot. Remapped by the caller through the same slotIdMap; a
    // boundary outside the copied range has no entry → null (never a stale cross-chat id).
    contextBoundaryMessageId: args.newBoundaryId,
    // ── MEMBER-PROJECTED — the prose channels the §3.6 strips transform for a non-host forker ───────────
    content: stripBody(variant.content) ?? variant.content,
    preContinueContent: stripBody(variant.preContinueContent),
    lastContinuationContent: stripAddition(variant.lastContinuationContent),
    reasoning: nullReasoning(variant.reasoning),
    preContinueReasoning: nullReasoning(variant.preContinueReasoning),
    lastContinuationReasoning: nullReasoning(variant.lastContinuationReasoning),
    // The replayable reasoning BLOCKS carry the same thinking prose as `reasoning` (plus opaque signatures), so
    // they take the same P3 cut: a deception-active source hands a non-host forker none of them.
    reasoningParts: posture.stripReasoning ? null : variant.reasoningParts,
    // ── HOST-PLANE — served ONLY behind a host gate, so it must not cross the member→host transition ────
    // `promptSnapshot` is the `AssembledPrompt` the turn actually SENT: the wire projection rides hidden spans
    // VERBATIM (member-visibility.ts "WHO SEES WHAT"), so the blob re-materializes every `<lie>` truth the body
    // strip above just removed, AND it embeds the whole assembled history including slots below a clamped
    // member's D16 floor that the SLOT copy correctly withheld. `params` + `macroDraws` are its two
    // co-passengers on the SAME host-gated reader (`loadVariantWire` selects exactly these three;
    // `chat.getVariantWire` is `requireHost`): `params` is the turn's effective `UserIntent` (stop
    // sequences, `compaction.instructions` prose, the `advanced.claudeEnv` escape hatch) and `macroDraws` is
    // the turn's user-macro draw record over host-authored pools. None of the three has ANY member-gated
    // reader, so a member-turned-host forker reading them through the fork's own inspector is the leak.
    promptSnapshot: hostPlane(variant.promptSnapshot),
    // A provider tool's call and result carry the model's own query and what came back, prompt material like the
    // snapshot: a member-turned-host forker gets none of them.
    providerItems: hostPlane(variant.providerItems),
    logprobs: hostPlane(variant.logprobs),
    // The delivered cue is prompt material, the same bytes the snapshot carries.
    cue: hostPlane(variant.cue),
    cueRole: hostPlane(variant.cueRole),
    params: hostPlane(variant.params),
    macroDraws: hostPlane(variant.macroDraws),
    // `rawContent` is the PRE-transform authored text and `macroFreezes` the volatile-macro values baked out of
    // it — both declared HOST-PLANE by their own contract (`schema/chat.ts`, `contracts/chat/messages.ts`:
    // served only on the host-gated variant wire view, never on `MessageView`). The receive transforms exist
    // partly to STRIP (a host regex can remove hidden material), so the raw is by definition PRE-strip bytes:
    // copying it forward hands a non-host forker exactly what the strip removed. LIVE, not dormant: the D129-F
    // writers are live (the user send's pre-transform text, `turn.ts`; the volatile-macro freeze on
    // commit, `freezeVariantContentStatement`) and every non-freeze content write CLEARS the
    // pair — so real rows carry these bytes and this strip is load-bearing on every member→host fork today.
    rawContent: hostPlane(variant.rawContent),
    macroFreezes: hostPlane(variant.macroFreezes),
    // ── COPIED — every column a MEMBER could already read in the source room (the fork grants nothing new) ─
    // Swipe position + the generation's identity/economics/diagnostics readout: `idx`, `model`, `provider`,
    // the token/cost/timing set, and the finish/stop/terminal reasons all ride the member-visible `MessageView`
    // (`generationId` too — the per-message cost key). `reasoningEffort`/`maxOutputTokens`/`apiErrorStatus` are
    // off-view but are scalar knobs/diagnostics that carry no authored prose.
    idx: variant.idx,
    model: variant.model,
    servedModel: variant.servedModel,
    tokenDetails: variant.tokenDetails,
    responseCache: variant.responseCache,
    provider: variant.provider,
    // Attribution outlives the row it names (SET NULL) and reveals only WHICH of the generator's connections
    // wrote the swipe — an id, not a secret; it rides beside `provider`/`model` as the same readout.
    connectionId: variant.connectionId,
    // Copy the durable state independently of the nullable FK: `recorded` + null is proof that the source
    // connection was deleted, while `unrecorded` + null means no connection was captured for this swipe.
    connectionAttributionProvenance: variant.connectionAttributionProvenance,
    reasoningEffort: variant.reasoningEffort,
    tokensIn: variant.tokensIn,
    tokensOut: variant.tokensOut,
    tokenProvenance: variant.tokenProvenance,
    cacheReadTokens: variant.cacheReadTokens,
    cacheWriteTokens: variant.cacheWriteTokens,
    // The reasoning-token count and the cost breakdown are economics figures beside `tokensOut`/`costUsd` — numbers,
    // no prose, the same member-readable readout.
    reasoningTokens: variant.reasoningTokens,
    reasoningTokenProvenance: variant.reasoningTokenProvenance,
    costUsd: variant.costUsd,
    costProvenance: variant.costProvenance,
    costDetails: variant.costDetails,
    contextWindow: variant.contextWindow,
    maxOutputTokens: variant.maxOutputTokens,
    ttftMs: variant.ttftMs,
    finishReason: variant.finishReason,
    stopReason: variant.stopReason,
    terminalReason: variant.terminalReason,
    apiErrorStatus: variant.apiErrorStatus,
    genStartedAt: variant.genStartedAt,
    genFinishedAt: variant.genFinishedAt,
    generationId: variant.generationId,
    requestIds: variant.requestIds,
    // `toolCalls` is on `MessageView` (the client's only tool read surface — members render the chips), so it
    // is member-plane by construction. `variableDelta` is the runtime-variable op-log whose folded state a
    // member already reads UNCLAMPED (`getRuntimeVariables` is member-gated; the D79 baseline below leans on
    // exactly that), and the fork's own fold depends on it. Metadata keeps economics and import residue;
    // its embedded continuation prose/offsets project with the copied canon and private signatures drop.
    toolCalls:
      posture.stripHidden && activeTools !== null ? memberToolCalls(activeTools, activeBefore ? snapshot.beforeContent : afterToolContent) : variant.toolCalls,
    variableDelta: variant.variableDelta,
    metadata: forkVariantMetadata(variant.metadata, posture, afterToolContent, variant.content),
    createdAt: variant.createdAt,
  };
}

/** THE SLOT COPY, same allow-list discipline as {@link forkVariantValues} (`Required<…$inferInsert>` ⇒ a new
 *  `messages` column fails `tsc` until classified). Every column here is COPIED: `messages` is a PURE SLOT
 *  (D26 — identity + attribution + selection, zero content bytes), and each field is already member-readable
 *  on `MessageView` (`seq`/`role`/`kind`/the three attribution stamps/`excludedFromPrompt`/the timestamps) or
 *  is a slot-local turn-origin counter (`initiator`/`automationDepth`). The two exceptions are structural:
 *  `chatId` re-homes to the fork, and `selectedVariantId` is born null to break the message↔variant circular
 *  FK — the caller flips it to the copied variant after the variant inserts. */
function forkSlotValues(args: {
  readonly slot: typeof messages.$inferSelect;
  readonly newId: MessageId;
  readonly newChatId: ChatId;
}): Required<typeof messages.$inferInsert> {
  const { slot } = args;
  return {
    id: args.newId,
    chatId: args.newChatId,
    selectedVariantId: null,
    seq: slot.seq,
    role: slot.role,
    kind: slot.kind,
    authorUserId: slot.authorUserId,
    characterId: slot.characterId,
    personaId: slot.personaId,
    excludedFromPrompt: slot.excludedFromPrompt,
    initiator: slot.initiator,
    automationDepth: slot.automationDepth,
    createdAt: slot.createdAt,
    editedAt: slot.editedAt,
  };
}

/** THE LINK COPY, same allow-list discipline (`Required<…$inferInsert>`). A `message_assets` link is MEMBER-PLANE:
 *  the room render grant reads it for every present member and the model wire reads it as the room's placement of
 *  the picture, so it is COPIED. The caller copies it only onto a copied slot whose copied body still cites the
 *  asset ({@link citedAssetIds}), so the fork places no picture its own canon does not show. */
function forkAssetLinkValues(args: {
  readonly link: typeof messageAssets.$inferSelect;
  readonly newId: MessageAssetId;
  readonly newMessageId: MessageId;
}): Required<typeof messageAssets.$inferInsert> {
  const { link } = args;
  return {
    // ── REMAPPED ──
    id: args.newId,
    messageId: args.newMessageId,
    // ── COPIED ──
    assetId: link.assetId,
    origin: link.origin,
    createdAt: link.createdAt,
  };
}

/** The `asset:` refs a copied variant's body columns cite, as written to the fork after the member strip. */
function citedAssetIds(values: Required<typeof messageVariants.$inferInsert>): AssetId[] {
  return [values.content, values.preContinueContent, values.lastContinuationContent].flatMap((body) =>
    typeof body === "string" ? assetIdsInContent(body) : [],
  );
}

/** Build the deep-copy statements (per slot: a fresh slot with a null pointer, then every variant, then
 *  the remapped `selectedVariantId` flip — FK-safe in that order). */
/** Copy ONE variant into the fork: fresh id, remapped slot + boundary pointers, and the §3.6 member→host
 *  projection ({@link forkVariantValues} owns the per-column classification). */
function copyVariantValues(args: {
  readonly variant: typeof messageVariants.$inferSelect;
  readonly newId: MessageVariantId;
  readonly newMessageId: MessageId;
  readonly slotIdMap: ReadonlyMap<MessageId, MessageId>;
  readonly posture: ForkCopyPosture;
}): Required<typeof messageVariants.$inferInsert> {
  const { variant, newId, newMessageId, slotIdMap, posture } = args;
  const newBoundaryId = variant.contextBoundaryMessageId !== null ? (slotIdMap.get(variant.contextBoundaryMessageId) ?? null) : null;
  return forkVariantValues({ variant, newId, newMessageId, newBoundaryId, posture });
}

/** The canon copy's statements PLUS the id remaps it built — the maps are handed to `ChatRpgOps.forkGame` so
 *  rpg re-keys its snapshot/journal rows onto exactly the variants the fork copied (§3.2). Both maps only
 *  contain COPIED rows, so they already encode the fork horizon (a floor-clamped / throughSeq-truncated slot is
 *  absent → its rpg rows drop by construction). */
interface CanonCopy {
  readonly stmts: BatchStmt[];
  readonly slotIdMap: ReadonlyMap<MessageId, MessageId>;
  readonly variantIdMap: ReadonlyMap<MessageVariantId, MessageVariantId>;
}

function buildCanonCopy(
  ctx: ChatContext,
  args: {
    readonly newChatId: ChatId;
    readonly slots: (typeof messages.$inferSelect)[];
    readonly variants: (typeof messageVariants.$inferSelect)[];
    /** The §3.6 member→host copy verdict for this forker — `forkVariantValues` owns what each class means
     *  per column. `stripHidden` is set when the forker is a NON-HOST of the source: they never held the host
     *  plane there, so copying it forward would launder it past the transition (they become HOST of the copy).
     *  `stripReasoning` adds the P3 deception arm. Both `false` for a host forker (they already read it all). */
    readonly posture: ForkCopyPosture;
    /** The source slots' `message_assets` links; {@link forkAssetLinkValues} says which survive. */
    readonly links: readonly (typeof messageAssets.$inferSelect)[];
  },
): CanonCopy {
  const db: Db = ctx.db;
  const slotIdMap = new Map<MessageId, MessageId>();
  const variantIdMap = new Map<MessageVariantId, MessageVariantId>();
  const citedBySlot = new Map<MessageId, Set<AssetId>>();
  const slotInserts: BatchStmt[] = [];
  const variantInserts: BatchStmt[] = [];
  const pointerFlips: BatchStmt[] = [];

  for (const slot of args.slots) {
    const newId = ctx.newMessageId();
    slotIdMap.set(slot.id, newId);
    slotInserts.push(batchStmt(db.insert(messages).values(forkSlotValues({ slot, newId, newChatId: args.newChatId }))));
  }
  for (const variant of args.variants) {
    const newId = ctx.newMessageVariantId();
    variantIdMap.set(variant.id, newId);
    const newMessageId = slotIdMap.get(variant.messageId);
    if (newMessageId !== undefined) {
      const values = copyVariantValues({ variant, newId, newMessageId, slotIdMap, posture: args.posture });
      variantInserts.push(batchStmt(db.insert(messageVariants).values(values)));
      citedBySlot.set(newMessageId, new Set([...(citedBySlot.get(newMessageId) ?? []), ...citedAssetIds(values)]));
    }
  }
  for (const slot of args.slots) {
    const newId = slotIdMap.get(slot.id);
    const newSelected = slot.selectedVariantId !== null ? variantIdMap.get(slot.selectedVariantId) : undefined;
    if (newId !== undefined && newSelected !== undefined) {
      pointerFlips.push(batchStmt(db.update(messages).set({ selectedVariantId: newSelected }).where(eq(messages.id, newId))));
    }
  }
  const linkInserts = args.links.flatMap((link) => {
    const newMessageId = slotIdMap.get(link.messageId);
    return newMessageId !== undefined && citedBySlot.get(newMessageId)?.has(link.assetId) === true
      ? [batchStmt(db.insert(messageAssets).values(forkAssetLinkValues({ link, newId: ctx.newMessageAssetId(), newMessageId })))]
      : [];
  });
  return { stmts: [...slotInserts, ...variantInserts, ...pointerFlips, ...linkInserts], slotIdMap, variantIdMap };
}

/** The fork's stats push (see the call-site note): chat-created/fork-lineage + every copied slot's
 *  SELECTED contribution + every copied swipe, each mirrored from the rebuild's folds. */
function pushForkStatsDeltas(
  ctx: ChatContext,
  stmts: BatchStmt[],
  args: {
    readonly ownerId: UserId;
    readonly characterIds: readonly CharacterId[];
    readonly slots: readonly (typeof messages.$inferSelect)[];
    readonly variants: readonly (typeof messageVariants.$inferSelect)[];
    readonly now: number;
  },
): void {
  const { ownerId, now } = args;
  ctx.applyStatsDelta(
    stmts,
    ctx.db,
    // newCharacter false by construction: a fork copies an existing room's seated characters, so the parent chat
    // already seats every character — a fork is never a character's first chat.
    chatCreatedDelta({
      ownerId,
      characterId: args.characterIds[0] ?? null,
      forked: true,
      newCharacter: false,
      now,
    }),
  );
  // The fork is a NEW ROOM FOR EVERY SEAT IT COPIES — the rebuild credits the forked chat to each
  // of its character participants, so each kept seat past the first rides its own census bump. Owner-grain
  // `chats`/`forkedChats` stay on the head delta above: one new room, however wide its roster.
  for (const [idx, characterId] of args.characterIds.entries()) {
    if (idx > 0) {
      ctx.applyStatsDelta(stmts, ctx.db, seatChatDelta({ ownerId, characterId, forked: true, newCharacter: false, now }));
    }
  }
  const variantsByMessage = new Map<string, (typeof messageVariants.$inferSelect)[]>();
  for (const v of args.variants) {
    variantsByMessage.set(v.messageId, [...(variantsByMessage.get(v.messageId) ?? []), v]);
  }
  for (const slot of args.slots) {
    const own = variantsByMessage.get(slot.id) ?? [];
    const selected = own.find((v) => v.id === slot.selectedVariantId);
    if (selected !== undefined) {
      appendStatsDeltas(
        ctx,
        stmts,
        canonMessageDelta({
          ownerId,
          row: {
            ...selected,
            characterId: slot.characterId,
            role: slot.role,
            createdAt: slot.createdAt,
            selectedIdx: selected.idx,
            variantCount: own.length,
          },
          sign: 1,
          now,
        }),
      );
    }
    for (const v of own) {
      if (v.id !== slot.selectedVariantId) {
        appendStatsDeltas(
          ctx,
          stmts,
          swipeVariantDelta({
            ownerId,
            row: { ...v, characterId: slot.characterId, msgCreatedAt: slot.createdAt },
            sign: 1,
            now,
          }),
        );
      }
    }
  }
}

/** The character seats a forker owns — the seated characters a fork carries. A fork moves room authority to the
 *  forker, who becomes the sole `runAsUserId` under which every seated character's card resolves. Cards are
 *  single-owned, so a seat the forker doesn't own would collapse to a blank card — rather than refuse the
 *  fork, we drop those seats. A synthetic group seat left by a room seated before the seat gate drops the same
 *  way. An owner forking their own chat keeps the rest of the roster unchanged. */
async function resolveOwnedCharacterSeats(ctx: ChatContext, forkerUserId: UserId, sourceParticipants: readonly ParticipantRow[]): Promise<CharacterSeatRow[]> {
  const characterSeats = sourceParticipants.flatMap((p) => {
    const actor = classifyParticipant(p);
    return actor?.kind === "character" && p.leftSeq === null ? [{ ...p, characterId: actor.characterId }] : [];
  });
  const seatable = await seatableCharacterIds(
    ctx.db,
    forkerUserId,
    characterSeats.map((s) => s.characterId),
  );
  return characterSeats.filter((s) => seatable.has(s.characterId));
}

/** D79 — THE FORK'S VARIABLE CARRY. The runtime variable state is DERIVED by folding the seq-ordered
 *  delta chain (every slot's selected-variant `variable_delta` ∪ every standalone out-of-turn batch), so a fork
 *  that copies only `seq >= floor` slots must reconstitute the invisible PREFIX or its fold diverges from the
 *  room's real state at the fork point (F6a: a silent gameplay-state reset). Carrying the pre-floor batches
 *  VERBATIM instead is the other half of the defect (F6b): a batch value later overwritten is one the forker
 *  could never read, and it resurfaces in the room they now host once a copied-slot deletion triggers a refold.
 *
 *  The fix is the VARIABLES TWIN of the compaction checkpoint the fork already applies to prose: invisible
 *  history COLLAPSES into one visible present-state marker. Under a floor we emit ONE synthetic standalone
 *  batch — the FOLD of the whole source chain through the floor boundary, expressed as `set` ops and stamped at
 *  the floor — then carry only the standalone batches ABOVE it and let the copied (already-floored) slots
 *  contribute as today. Consequences, all three of the ruling's invariants: the fork's fold is byte-equal to the
 *  source's real state at the fork point; no pre-floor batch CONTENT survives (superseded values are folded
 *  away — what remains is the room state as the member walked in at their `joinSeq`, which their unclamped
 *  `getRuntimeVariables` already reads); no pre-floor seq stamp survives.
 *
 *  BOUNDARY = the floor INCLUSIVE (deltas at `seq <= floor` fold into the baseline). Two reasons, one shape:
 *  D79's interval algebra makes the row AT `joinSeq` the member's entry context, and the fold's stable
 *  seq-sort applies a standalone batch AFTER a message at the SAME seq — so a floor-EXCLUSIVE baseline stamped
 *  at the floor would clobber the copied floor row's own delta on every later refold. The floor row's delta is
 *  therefore inside the baseline AND on its copied slot; harmless by construction, because the baseline is an
 *  absolute `set` snapshot that lands after it, never a relative re-application.
 *
 *  DEVIATION FROM THE RULING'S LITERAL RECIPE (receipt): the ruling says to fold the source at
 *  `min(throughSeq, head)` — the state at the FORK POINT — and then still replay the above-floor deltas on top.
 *  `VarOp` is NOT idempotent (`inc`/`dec`/`add` — `@orb/kit/macro::applyVarOp`), so that composition
 *  double-counts every above-floor `inc`/`add` and breaks the ruling's own stated invariant ("byte-equal to the
 *  room's real state at the fork point"). The invariant wins over the recipe: the baseline is the fold through
 *  the FLOOR, which composes with the replayed above-floor deltas to exactly that state for every op kind.
 *
 *  An UNFLOORED forker (host, `full`, born-here) is unchanged: no baseline, every standalone batch within the
 *  fork horizon carries verbatim. A `throughSeq` BELOW the floor selects an empty visible slice — no canon, and
 *  therefore no variable state either (state as of a seq the forker may not read is exactly F6b). */
function buildForkStandaloneDeltas(args: {
  /** The source chat's WHOLE fold source (`loadVariableDeltas`): message deltas (`messageId` set) ∪ standalone
   *  batches (`messageId` null), message-before-standalone at equal seq — the order `foldChain` relies on. */
  readonly chain: readonly { readonly seq: number; readonly messageId: MessageId | null; readonly delta: readonly VarOp[] }[];
  readonly historyFloorSeq: HistoryFloorSeq;
  readonly throughSeq: number | undefined;
}): StandaloneVariableDelta[] {
  const { chain, historyFloorSeq, throughSeq } = args;
  const inHorizon = (seq: number): boolean => throughSeq === undefined || seq <= throughSeq;
  const standalone = chain.filter((e) => e.messageId === null);
  // Standalone batches carry into the fork only up to the fork point — a truncated fork must not claim a delta
  // stamped past its horizon (mirrors the compaction-checkpoint gate) — and, under a floor, only ABOVE the
  // baseline that already folded everything at or below it.
  const carryAbove = (aboveSeq: number): StandaloneVariableDelta[] =>
    standalone.filter((e) => e.seq > aboveSeq && inHorizon(e.seq)).map((e) => ({ seq: e.seq, delta: [...e.delta] }));
  if (historyFloorSeq <= NO_HISTORY_FLOOR) {
    // Unfloored: nothing collapses. `messages.seq` is 1-based, so "above 0" is every batch.
    return carryAbove(NO_HISTORY_FLOOR);
  }
  if (!inHorizon(historyFloorSeq)) {
    return [];
  }
  const baselineFold = foldChain(chain.filter((e) => e.seq <= historyFloorSeq));
  const baseline: StandaloneVariableDelta[] =
    Object.keys(baselineFold).length === 0
      ? []
      : [{ seq: historyFloorSeq, delta: Object.entries(baselineFold).map(([key, value]) => ({ op: "set" as const, key, value })) }];
  return [...baseline, ...carryAbove(historyFloorSeq)];
}

/** `forkChat` — deep copy. Gate the fork (host, OR the sole present human), copy
 *  the chat + seated characters + canon + injections with fresh ids into a new chat where the forker is host, in one atomic
 *  batch. Emits `chatCreated`.
 *
 *  D16 join-history clamp: a fork COPIES canon into a room the forker HOSTS, so it is a read path with a
 *  permanent product — an unfloored copy would launder every pre-join row past the forker's own
 *  `joinHistoryVisibility` and hand them host authority over it. The copy floor is the forker's
 *  `historyFloorSeq` (`loadMessageSlots`), and the compaction checkpoint only rides along for an UNCLAMPED
 *  forker (the summary covers canon from seq 1, so a clamped forker would carry a distillation of exactly
 *  the rows the floor withheld). A host forker is unclamped; a solo non-host forker carries only their own
 *  floor-allowed rows — the clamp stays correct under the refined gate. */
/** P3 §3.6: does the fork copy strip the REASONING channel? Only when the forker is a NON-HOST of the source
 *  AND the source game is DECEPTION-ACTIVE (resolved via the injected rpg op; `false` for a non-game / a host
 *  forker / a non-deception chat — no regression). Hoisted to keep `createForkChat` under the complexity gate. */
async function resolveForkStripReasoning(ctx: ChatContext, chatId: ChatId, forkerReadsHidden: boolean): Promise<boolean> {
  if (forkerReadsHidden) {
    return false;
  }
  return (await ctx.rpg?.resolveReasoningHostOnly(chatId)) ?? false;
}

/** A fork is born a PLAIN chat: strip the rpg game pointer. `rpg_games` is a per-chat row keyed to the SOURCE
 *  chat, so a copied `metadata.rpg` would DANGLE on the fork (getGame(fork) → NOT_FOUND, which crashed the
 *  panel header). The rpg game (if any) is CLONED separately by `forkGameOntoFork` (which writes the fork's OWN
 *  valid pointer LAST); this strip keeps the COPIED-metadata pointer off the fork so the two reconcile.
 *  `modelPictures` is the funder's own consent to spend their image connection (D298), and the forker funds the
 *  fork, so it starts off. Every other metadata field carries. */
function forkMetadataWithoutGame(meta: ChatMetadata | null): ChatMetadata | null {
  if (meta === null || (meta.rpg === undefined && meta.modelPictures === undefined)) {
    return meta;
  }
  const { rpg: _droppedGamePointer, modelPictures: _droppedFunderConsent, ...rest } = meta;
  return rest;
}

async function commitForkBatch(ctx: ChatContext, chatId: ChatId, metadata: ChatMetadata | null, stmts: readonly BatchStmt[]): Promise<void> {
  try {
    await ctx.db.batch(batchMany(stmts));
  } catch (err) {
    if (carriesAssetBackground(metadata) && isConstraintViolation(err)?.kind === "not-null") {
      const unavailable = new ChatOperationError(CHAT_OP_CODES.backgroundUnavailable, `chat ${chatId}: the background asset is no longer available`);
      unavailable.cause = err;
      throw unavailable;
    }
    throw err;
  }
}

/** FORK CLONES THE GAME (fork-clones-the-game §3.2): AFTER the chat's atomic fork batch commits, ask rpg to
 *  re-key its whole vertical onto the fork through the id maps `buildCanonCopy` built (they encode the fork
 *  horizon — floor-clamped + throughSeq-truncated). rpg writes the fork's OWN pointer LAST (crash-safe). A
 *  non-game source is a no-op and the fork stays plain — reconciling with the metadata strip.
 *  A clone FAILURE is DEGRADED-not-broken: the fork already committed as a valid plain chat, so LOG and ship it
 *  plain rather than fail the whole fork (the stopgap posture — a plain fork never crashes; the W-G
 *  dangling-pointer heal covers any desync). Runs BEFORE the fork's read-back so the returned `ChatDetailData`
 *  carries the fresh pointer. The clone still passes the forker's `readsHidden` posture so its host-secret
 *  strips (steeringNote / foreign gmPresetId / hidden-span tracker prose) stay wired as DEFENSE-IN-DEPTH —
 *  the verb gate already closes the multi-human member→host §3.6 laundering case (a non-host may fork only a
 *  solo room, which has no other human to launder to), so these strips are belt, retained against a future
 *  gate relaxation. */
async function forkGameOntoFork(
  ctx: ChatContext,
  args: {
    readonly sourceChatId: ChatId;
    readonly newChatId: ChatId;
    readonly canonCopy: CanonCopy;
    readonly forker: { readonly userId: UserId; readonly readsHidden: boolean };
  },
): Promise<void> {
  try {
    await ctx.rpg?.forkGame({
      sourceChatId: args.sourceChatId,
      newChatId: args.newChatId,
      slotIdMap: args.canonCopy.slotIdMap,
      variantIdMap: args.canonCopy.variantIdMap,
      forker: args.forker,
    });
  } catch (err) {
    getLog(ctx.logger).warn(
      { event: "chat.fork.game_clone_failed", err, sourceChatId: args.sourceChatId, newChatId: args.newChatId },
      "chat: fork game-clone failed — the fork ships as a plain chat",
    );
  }
}

/** THE FORK GATE: the member→host secret-laundering risk exists ONLY when ANOTHER
 *  human could receive a laundered secret, so a fork is allowed when the caller is the HOST (role==="host",
 *  D19/D64 — a transferred-to NEW host qualifies, NOT first-join-seq) OR the SOLE present HUMAN in the room (a
 *  solo game/chat — nothing to launder; the sole remaining human forking their own room is always safe, even
 *  when the host left without a handoff). ONLY a non-host caller with ANOTHER present human member is refused —
 *  `ChatOperationError('not_host')`, a known-existence authority refusal (the caller IS a present member; the
 *  non-member case already threw the leak-free `ChatNotFoundError` at `requireParticipant`). Human = a
 *  `kind:"human"` present row (a seated character / agent is never a human recipient of a laundered secret).
 *
 *  The HOST half of the verdict routes through the ONE injected `can()` seam (`substrate/auth::permitsHost`,
 *  Spine-Identity-and-Auth invariant 6) — never an inline `role === "host"`. The composite is still chat's own policy: the
 *  seam answers "is this caller the host?", this function decides what that means for a fork. */
function assertForkAllowed(args: {
  readonly can: ChatContext["can"];
  readonly principal: Principal;
  readonly role: ParticipantRow["role"];
  readonly sourceParticipants: readonly ParticipantRow[];
  readonly chatId: ChatId;
}): void {
  const { can, principal, role, sourceParticipants, chatId } = args;
  const presentHumanCount = sourceParticipants.filter((r) => classifyParticipant(r)?.kind === "human").length;
  if (!permitsHost(can, principal, role) && presentHumanCount > 1) {
    throw new ChatOperationError(CHAT_OP_CODES.notHost, `chat ${chatId}: only the host may fork a multi-human room`);
  }
}

function createForkChat(ctx: ChatContext, deps: ForkDeps): ChatService["forkChat"] {
  return async ({ principal, chatId, throughSeq }: ForkChatParams): Promise<ForkData> => {
    // `requireParticipant` first — a non-member gets a leak-free `ChatNotFoundError` (never reveal existence);
    // then `assertForkAllowed` enforces the host-or-sole-human fork gate. The
    // member→host strips downstream are DEFENSE-IN-DEPTH: this gate closes the multi-human laundering case at
    // the source, and the solo arm has no OTHER human to launder to, so the strips are belt (safe if it relaxes).
    const membership = await requireParticipant(ctx, principal, chatId);
    const { chat: source, historyFloorSeq } = membership;
    const now = ctx.now();
    const newChatId = ctx.newChatId();

    // D106: variable operations carry room activity, not canon bytes. Fold the whole chain so the
    // floored fork retains present state without copying pre-floor history verbatim.
    const [variables, userMacroValues, slots, injections, sourceParticipants, chainDeltas] = await Promise.all([
      loadStoredVariables(ctx.db, chatId),
      loadStoredUserMacroValues(ctx.db, chatId),
      loadMessageSlots(ctx.db, chatId, throughSeq, historyFloorSeq),
      loadChatInjections(ctx.db, chatId),
      loadParticipants(ctx.db, chatId),
      loadVariableDeltas(ctx.db, chatId),
    ]);

    assertForkAllowed({ can: ctx.can, principal, role: membership.role, sourceParticipants, chatId });

    // §3.6 member-strip across the fork boundary (now DEFENSE-IN-DEPTH — the gate above closes the multi-human
    // member→host laundering case; the solo arm has no other human to launder to). The forker's SOURCE-room
    // role decides whether the copied bodies keep their hidden-class spans. A HOST forker copies verbatim; the
    // only forker reaching here who is NOT the host is a SOLO human (no other human present), whose strip is
    // harmless belt. Retained against a future gate relaxation.
    const forkerReadsHidden = viewerReadsHidden(membership);
    // P3 §3.6 (belt): on a DECEPTION-active source, a NON-HOST forker also loses the reasoning channel in the
    // copy — reachable now only for the solo non-host human arm (belt); a host forker keeps it. See
    // `resolveForkStripReasoning`.
    const stripReasoning = await resolveForkStripReasoning(ctx, chatId, forkerReadsHidden);
    // The fork's variable delta log: the fork-horizon standalone batches, prefixed under a floor by the ONE
    // synthetic present-state baseline that stands in for the invisible pre-floor history (D79 — see
    // `buildForkStandaloneDeltas` for the whole derivation).
    const forkStandaloneDeltas = buildForkStandaloneDeltas({ chain: chainDeltas, historyFloorSeq, throughSeq });
    // The fork carries only the character seats the forker owns. The canon is copied whole regardless,
    // so a dropped character's prior lines survive in the fork; only the live seat is gone.
    const keptCharacterSeats = await resolveOwnedCharacterSeats(ctx, principal.userId, sourceParticipants);
    // The pin carries whoever owns it: a pin resolves live even when its owner is not in the room,
    // so forking never changes who the card means.
    const forkAnchorPersonaId = source.anchorPersonaId;
    const slotIds = slots.map((s) => s.id);
    const [variants, links] = await Promise.all([loadVariantsByMessageIds(ctx.db, slotIds), loadMessageAssetLinks(ctx.db, chatId, slotIds)]);

    // The compaction checkpoint copies only when it is covered by the fork point (else a truncated fork
    // would claim a summary over trimmed turns) AND the forker is unclamped (a `from-join` forker's floor
    // withheld the very rows the summary distills — carrying it would re-expose them as prose).
    const keepCheckpoint =
      source.compactedAtSeq !== null && (throughSeq === undefined || source.compactedAtSeq <= throughSeq) && historyFloorSeq <= NO_HISTORY_FLOOR;

    // The fork's runtime cache is the fold of the copied selected-variant chain (recomputed from the
    // possibly-truncated `slots` — a partial fork must not claim the source's full-chain cache) ∪ the carried
    // standalone batches. `foldChain`'s sort is stable and `forkStandaloneDeltas` comes second, so a batch folds
    // AFTER a slot at the same seq — which is what lands the floored baseline over the floor row's own delta.
    const forkRuntimeCache = foldChain([
      ...slots.map((s) => {
        const selected = variants.find((v) => v.id === s.selectedVariantId);
        const parsed = variableDeltaSchema.safeParse(selected?.variableDelta);
        return { seq: s.seq, delta: parsed.success ? parsed.data : [] };
      }),
      ...forkStandaloneDeltas,
    ]);

    const forker = sourceParticipants.find((r) => r.userId === principal.userId);
    const participantRows: (typeof chatParticipants.$inferInsert)[] = [
      {
        id: ctx.newParticipantId(),
        chatId: newChatId,
        kind: "human",
        userId: principal.userId,
        role: "host",
        activePersonaId: forker?.activePersonaId ?? null,
        joinedAt: now,
        joinSeq: 0,
      },
      ...keptCharacterSeats.map((r) => ({
        id: ctx.newParticipantId(),
        chatId: newChatId,
        kind: "character" as const,
        characterId: r.characterId,
        role: "member" as const,
        talkativeness: r.talkativeness,
        disabled: r.disabled,
        joinedAt: now,
        joinSeq: 0,
      })),
    ];

    const canonCopy = buildCanonCopy(ctx, { newChatId, slots, variants, links, posture: { stripHidden: !forkerReadsHidden, stripReasoning } });
    const strikeCopy = await ctx.memoryStrikes.forkStrikes({
      sourceChatId: chatId,
      newChatId,
      hostUserId: principal.userId,
      slotIdMap: canonCopy.slotIdMap,
      seatedCharacterIds: new Set(keptCharacterSeats.map((seat) => seat.characterId)),
      createdAt: now,
    });
    const forkMetadata = forkMetadataWithoutGame(source.metadata);
    const stmts: BatchStmt[] = [
      batchStmt(
        ctx.db.insert(chats).values({
          id: guardedChatId(ctx.db, newChatId, forkMetadata),
          title: source.title,
          parentChatId: chatId,
          forkedAt: now,
          // The copy carries the parent's injections and books, and the parent link can later be cleared.
          everShared: source.everShared,
          // BORN CLAIMED (R0 §4.2): a fork arrives with the parent's canon already copied into it, so
          // there is no unstarted state for a husk to represent and the reaper must never see it.
          // `startChat` is the ONE mint that produces a husk. The fork's OWN creation stats fire here
          // in this batch (`pushForkStatsDeltas`), never at a claim — nothing is deferred for a fork.
          startedAt: now,
          anchorPersonaId: forkAnchorPersonaId,
          compactSummary: keepCheckpoint ? source.compactSummary : null,
          compactedAtSeq: keepCheckpoint ? source.compactedAtSeq : null,
          // DROP the rpg game pointer on a fork: `rpg_games` is a PER-CHAT row keyed to the SOURCE chat, so a
          // copied pointer would dangle (getGame(fork) → NOT_FOUND → the panel crashed). The fork is born a plain
          // chat HERE; the rpg game (if any) is CLONED below via `ctx.rpg?.forkGame`, which writes the fork's OWN
          // (valid) pointer LAST. So the copied-metadata strip stays correct AND the game clones — the two
          // reconcile: a plain-chat fork stays plain (forkGame is a no-op), a game-chat fork gains a fresh
          // game + fresh pointer. Everything else in metadata carries.
          metadata: forkMetadata,
          variableValues: variables,
          runtimeVariables: Object.keys(forkRuntimeCache).length > 0 ? forkRuntimeCache : null,
          standaloneVariableDeltas: forkStandaloneDeltas.length > 0 ? forkStandaloneDeltas : null,
          // The parent's user-macro picks carry the same as ChoiceBlock picks (D46/D169): a fork continues
          // the same setup, member-readable in the source room, so it copies verbatim (no strip applies).
          userMacroValues,
          createdAt: now,
          updatedAt: now,
        }),
      ),
      batchStmt(ctx.db.insert(chatParticipants).values(participantRows)),
      ...canonCopy.stmts,
      ...strikeCopy,
      ...injections.map((inj) => batchStmt(ctx.db.insert(chatInjections).values({ ...inj, id: ctx.newInjectionId(), chatId: newChatId }))),
    ];

    // The rebuild counts the copied canon under the new room, so the live path must too. Owner = the
    // fork's host. The census counts EVERY kept (forker-owned) seated character; the first is the primary.
    pushForkStatsDeltas(ctx, stmts, {
      ownerId: principal.userId,
      characterIds: keptCharacterSeats.map((r) => r.characterId),
      slots,
      variants,
      now,
    });

    await commitForkBatch(ctx, chatId, forkMetadata, stmts);

    // FORK CLONES THE GAME (§3.2) — runs AFTER the atomic batch, BEFORE the read-back (so the returned
    // `ChatDetailData` carries the fresh pointer). Degraded-not-broken on failure. See `forkGameOntoFork`.
    await forkGameOntoFork(ctx, { sourceChatId: chatId, newChatId, canonCopy, forker: { userId: principal.userId, readsHidden: forkerReadsHidden } });

    await deps.emit({ type: "chatCreated", chatId: newChatId });
    // Fan `chatsChanged` to the new room's present human members so their chat list gains the row.
    await ctx.emitChatChanged(newChatId, { detail: true });

    const forkRow = await loadChatRow(ctx.db, newChatId);
    if (forkRow === undefined) {
      throw new ChatNotFoundError(newChatId);
    }
    const participants = await deps.loadParticipantViews(newChatId);
    const identities = await loadChatIdentityProducer(ctx.db, { participants, anchorPersonaId: forkRow.anchorPersonaId });
    return {
      chat: toChatDetail({
        chat: forkRow,
        participants,
        identities,
        viewerUserId: principal.userId,
        viewerOwnedCharacterIds: await resolveViewerOwnedCharacterIds(ctx.getCard, participants, principal.userId),
        // The forker is the NEW room's born-here host (`joinSeq` 0) — unclamped in the fork, which already
        // carries only what their source-room floor allowed.
        anchor: await resolveAnchor(ctx, participants, forkRow.anchorPersonaId),
      }),
    };
  };
}

/** The fork verb bundle. `deps` carries the chat bus `emit` + the `loadParticipantViews` resolver. */
export function createFork(ctx: ChatContext, deps: ForkDeps): ForkVerbs {
  return {
    forkChat: createForkChat(ctx, deps),
  };
}
