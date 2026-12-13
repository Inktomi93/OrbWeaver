// The canon-edit verbs (non-generation slot/variant mutations). A message is a slot (messages) joined to
// its selected variant: an edit mutates the variant content/reasoning, or the slot's selection/attribution/
// hidden/seq — never doubling content. Each verb: gate → the correct mutation → emit the room-public bus
// event → return the fresh MessageView (or void for the bulk mutators).
//
// Prose rewrites and greeting steps preserve replaced non-card text as variants. `applyProseRewrite`
// (C3) lands a host-CONFIRMED automation rewrite as a NEW VARIANT of the audited slot rather than overwriting
// it, because a machine-authored rewrite of settled prose must be revertible and a swipe already is one. It is
// not "doubling content" — it is a swipe, the shape this schema was built for; the doubling ban is about one
// BODY living in two places, which is exactly what an in-place edit here would have forced (a snapshot column
// beside the variant it snapshots).
//
// Authority: edit/delete a slot is author-or-host; reorder + re-attribute is host-only; the C3 rewrite door is
// host-only (see its own header). The bulk
// deleteMessages gates each target's author independently (the host clears any; a member clears only their own).
//
// reattributeMessages/reattributePersona deliberately emit one messageEdited per slot (an attribution
// re-stamp is a slot edit). duplicateMessage copies the selected variant's content + economics and the slot's
// asset links that content cites; params/
// promptSnapshot are not carried onto the copy (a duplicate is a fresh slot); its source generation window is retained.
//
// THE §3.6 RETURN BELT (D110 §3.6 / D106 one-verdict). Every verb here that hands a `MessageView` back to its
// CALLER routes the return through {@link projectEditReturn} — the same seam `turn.ts` and (via
// `projectViewForMember`) `listMessages` use. It is a FAIL-CLOSED belt, not a live hole being patched: the
// author-or-host gate already means only a HOST reaches a reasoning-carrying row, because every producer writes
// assistant slots with `authorUserId: null` (turn commit + postNarratorMessage) and a human's own user row
// carries no model reasoning. But that is a WRITE-SIDE convention, not a schema guarantee — the
// `messages_attribution_shape` CHECK permits `role='assistant'` + a non-null `author_user_id` — so a future
// producer stamping an author onto a generated row would silently turn these returns into a member-reachable
// reasoning/hidden-span leak. The belt makes the boundary hold on the CALLER's role instead of on that
// convention. The invariant itself is separately named by a test (tests/server/domain/chat/engine/core-reasoning.int.test.ts: a reasoning-carrying assistant
// slot is authorUserId-null), so a violating write is caught by a red test, not by a leak.
//
// The EMITTED bus event deliberately carries the UNSTRIPPED view: the bus fan-out strips per-SUBSCRIBER
// (`stripChatEventForMember` at the live transport + the durable replay), so pre-stripping here would withhold
// the host's own payload. Strip the return; emit the truth.

import type { ClaimChatOp, HostTierRegexAllow, MessageView, ReattributeScope, RoomClaim } from "@orb/contracts/chat";
import { isReattributableReply, isSeededGreetingRow, macroFreezeRecordSchema, parseVariantMetadata } from "@orb/contracts/chat";
import type { ParticipantRoleState } from "@orb/contracts/identity";
import type { StatsDelta } from "@orb/contracts/stats";
import type { BatchStmt } from "@orb/db/query";
import { batchMany } from "@orb/db/query";
import { assetIdsInContent, stripHiddenSpans } from "@orb/kit/content";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { CharacterId, ChatId, MessageId, PersonaId, UserId } from "@orb/kit/ids";
import type { MacroFreeze, RandomSource } from "@orb/kit/macro";
import { PARTICIPANT_ROLES } from "@orb/kit/message-author";
import type { RegexPassCall, RegexTarget } from "@orb/kit/regex";
import { messageTargetOf, regexCallReadsRetrieval } from "@orb/kit/regex";
import { stripSelfSpeakerLabel } from "@orb/kit/speaker-label";
import type { IanaTimeZone } from "@orb/kit/time";
import { getLog } from "#foundation/observability";
import { sha256Hex } from "#primitives/content-hash";
import { captureParticipantRole } from "#primitives/role-data";
import type { ChatAssemblyOps } from "../assembly/ops.ts";
import type { ActiveTurns } from "../contract/active-turns.ts";
import type { TurnMacroContextArgs } from "../contract/assembly-macros.ts";
import type { ChatContext, ChatServiceDeps } from "../contract/context.ts";
import type { EmitDurableChatEventOp } from "../contract/engine-context.ts";
import { CHAT_OP_CODES, ChatNotFoundError, ChatOperationError } from "../contract/errors.ts";
import type { ResolveForeignInputsOp } from "../contract/foreign.ts";
import type { RetainedCanonCapturedView } from "../contract/generation-observation.ts";
import type {
  ApplyProseRewriteParams,
  ClearReasoningParams,
  DeleteMessagesParams,
  DuplicateMessageParams,
  EditMessageParams,
  EditReasoningParams,
  EditToolCallParams,
  MoveMessageParams,
  ReattributeMessagesParams,
  ReattributePersonaParams,
  SelectVariantParams,
  SetMessageHiddenParams,
  SetSeededGreetingParams,
} from "../contract/params.ts";
import type { RegexNoticeEpisode } from "../contract/results.ts";
import type { ChatService } from "../contract/service.ts";
import { requireAuthorOrHost, requireHost, requireParticipant } from "../guard.ts";
import {
  appendVariantStatements,
  buildCommittedMessageView,
  deleteMessagesStatement,
  editMessageContentStatements,
  editReasoningStatements,
  editToolCallsCasStatement,
  freezeVariantContentStatement,
  insertCanonMessageStatements,
  insertMessageAssetStatements,
  presentCharacterSeatFence,
  reattributeMessagesStatement,
  reattributePersonaStatement,
  retryLostCanonHead,
  selectActiveVariantStatement,
  setMessageHiddenStatement,
  setMessageSeqStatement,
  shiftSeqRangeStatement,
} from "../persistence/canon-write.ts";
import {
  commitGenerationObservationRemoval,
  generationObservationRemovalStatements,
  loadGenerationObservationsForRemoval,
} from "../persistence/generation-observation.ts";
import { loadMessageAssetLinks } from "../persistence/message-asset-links.ts";
import { isCharacterSeated, loadParticipants } from "../persistence/participants-read.ts";
import {
  loadAuthoredUserMessageIds,
  loadHasUserMessage,
  loadMessageSeqs,
  loadMessageView,
  loadSlotTarget,
  loadVariableDeltas,
  loadVariantDelta,
  loadVariantMessageId,
  normalizeToolOrdinals,
  readRetainedCanonContributions,
  retainOpenGreetingWindow,
} from "../persistence/queries.ts";
import { commitRetainedCanonStats, prepareRetainedCanonStats } from "../persistence/retained-canon.ts";
import { runtimeVariablesUpdateStatement } from "../persistence/runtime-variables.ts";
import { assertAuthorOrHost, isBelowHistoryFloor, permitsHost } from "../substrate/auth/index.ts";
import { continuationToolsAreUndone } from "../substrate/content-signatures.ts";
import type { SaveGreetingTexts } from "../substrate/greeting-regex.ts";
import { projectViewReturnForViewer, viewerReadsHidden } from "../substrate/member-visibility.ts";
import { ownedCitedAssetIds } from "../substrate/owned-citations.ts";
import { classifyParticipant } from "../substrate/participant-actor.ts";
import { hostUserIdOf } from "../substrate/participants-host.ts";
import { hostConsentOf, humanSeatPersonasOf } from "../substrate/participants-humans.ts";
import { createRegexNoticeEpisode } from "../substrate/regex-notice-episode.ts";
import { regexAllowOf, resolveHostTierRegexScripts } from "../substrate/regex-tier.ts";
import { foldChain } from "../substrate/runtime-variables.ts";
import {
  appendStatsDeltas,
  canonMessageDelta,
  canonRowOf,
  editMessageDelta,
  editReasoningDelta,
  swipeRowOf,
  swipeVariantDelta,
} from "../substrate/stats-delta.ts";

/** The collaborators not on `ChatContext`. `resolveForeignInputs` backs the runOnEdit re-apply only:
 *  editMessage needs the host-global + chat-preset regex sources. */
interface EditDeps {
  readonly assembly: ChatAssemblyOps;
  readonly emit: ChatServiceDeps["emit"];
  readonly resolveForeignInputs: ResolveForeignInputsOp;
  /** The husk→real transition (R0). Handed to every verb of the bundle by {@link claiming}. */
  readonly claimChat: ClaimChatOp;
  /** The room's in-flight turn registry: `moveMessage` refuses while it holds a turn for the chat. */
  readonly activeTurns: ActiveTurns;
  /** The service PRNG, threaded to the D129-F freeze-at-selection bake ({@link freezeSelectedVariant}) and the
   *  runOnEdit regex macro context. A selection that has a stored freeze record consumes NO draw at all (it
   *  replays), so the bake draws only for the first freeze of a never-frozen alternate. */
  readonly prng: RandomSource;
  /** The greeting save pass a step to a card alternate runs through, as the seeded greeting did. */
  readonly saveGreetingTexts: SaveGreetingTexts;
}

/** The canon-edit slice of `ChatService` this grouped file owns. */
type EditVerbs = Pick<
  ChatService,
  | "selectVariant"
  | "editMessage"
  | "setSeededGreeting"
  | "applyProseRewrite"
  | "setMessageHidden"
  | "editToolCall"
  | "deleteMessages"
  | "editReasoning"
  | "clearReasoning"
  | "moveMessage"
  | "duplicateMessage"
  | "reattributeMessages"
  | "reattributePersona"
>;

/** The room's claim as {@link claiming} hands it to a verb: called after the verb's last refusal, before its first write. */
type ClaimRoom = () => Promise<RoomClaim>;

/** One bundle verb before {@link claiming} wraps it: the service signature plus its room's claim. */
type ClaimingVerb<K extends keyof EditVerbs> = (params: Parameters<EditVerbs[K]>[0], claim: ClaimRoom) => ReturnType<EditVerbs[K]>;

/** The §3.6 RETURN belt (see the file header): the ONE projection every edit-verb `MessageView` return routes
 *  through. Binds this domain's rpg deception verdict onto the shared `projectViewReturnForViewer` seam. A HOST
 *  caller is IDENTITY — the same object, no rpg read — so the host return stays byte-identical; a non-host
 *  caller gets the hidden-span body strip plus, on a deception-active game, the reasoning channel withheld. */
async function projectEditReturn(ctx: ChatContext, view: MessageView, viewer: { readonly role: ParticipantRoleState }): Promise<MessageView> {
  return await projectViewReturnForViewer(view, viewer, async (chatId) => (await ctx.rpg?.resolveReasoningHostOnly(chatId)) ?? false);
}

/** Loads a slot joined to its selected variant and verifies it belongs to `chatId` — a missing or
 *  foreign-chat slot collapses to one leak-free NOT_FOUND. */
async function loadSlotInChat(ctx: ChatContext, chatId: ChatId, messageId: MessageId): Promise<MessageView> {
  const view = await loadMessageView(ctx.db, messageId);
  if (view === undefined || view.chatId !== chatId) {
    throw new ChatNotFoundError(chatId);
  }
  return view;
}

async function loadRetainedSlotInChat(ctx: ChatContext, chatId: ChatId, messageId: MessageId): Promise<RetainedCanonCapturedView> {
  const contributions = await readRetainedCanonContributions(ctx.db, chatId, [messageId]);
  const view = contributions.views[0];
  if (view === undefined) {
    throw new ChatNotFoundError(chatId);
  }
  return { ...view, contributions };
}

/** Re-reads a slot's MessageView after a write. A racing delete surfaces as a leak-free NOT_FOUND. */
async function reloadSlot(ctx: ChatContext, chatId: ChatId, messageId: MessageId): Promise<MessageView> {
  const view = await loadMessageView(ctx.db, messageId);
  if (view === undefined) {
    throw new ChatNotFoundError(chatId);
  }
  return view;
}

/** Strips a leaked leading self-label from a character-voiced slot edit; a user/system row keeps its
 *  content verbatim. A hostless room / null card degrades to a tag-only no-op, never an error. */
async function purifyEditedContent(
  ctx: ChatContext,
  args: {
    readonly hostUserId: UserId | null;
    readonly slot: MessageView;
    readonly content: string;
  },
): Promise<string> {
  if (args.slot.characterId === null || args.hostUserId === null) {
    return args.content;
  }
  const card = await ctx.getCard({
    ownerId: args.hostUserId,
    characterId: args.slot.characterId,
  });
  return stripSelfSpeakerLabel(args.content, card?.name ?? "");
}

/** The target an edited slot's save pass re-runs, its role's (`messageTargetOf`). A system slot has none: no
 *  save pass wrote it, so an edit re-applies nothing to it. */
function editTargetFor(role: MessageView["role"]): RegexTarget | null {
  return role === "system" ? null : messageTargetOf({ role });
}

/**
 * Re-runs the host-tier receive regex, filtered to runOnEdit === true, on an edited slot's content before
 * persist. The script set is the same union a turn resolves — ONE seam (`ctx.resolveRegexSources`), so the
 * edit path can never drift from the turn path the way three hand-assembled blob reads could.
 * Two-phase so the no-script common case stays cheap: only when a runOnEdit script exists is the full
 * assemble ctx gathered. The gather gets no PRNG (stable resolution — an edit must not draw randomPick); the
 * regex macro context draws from the service PRNG.
 */
async function applyRunOnEditRegex(
  ctx: ChatContext,
  deps: EditDeps,
  args: {
    readonly chatId: ChatId;
    readonly slot: MessageView;
    readonly participants: Awaited<ReturnType<typeof loadParticipants>>;
    readonly anchorPersonaId: PersonaId | null;
    readonly editorUserId: UserId;
    readonly editorPersonaId: PersonaId | null;
    readonly content: string;
    /** The room's regex levers, off the chat row the caller already holds. A runOnEdit re-apply must
     *  run the SAME set a live turn would, so a tier this room switched off is switched off here too. */
    readonly regexAllow: HostTierRegexAllow;
    /** The editor's zone, for a `{{time}}` in a script's replacement. */
    readonly timeZone: IanaTimeZone | undefined;
    /** This edit's record of host scripts the re-apply did not apply; the verb drains it after the write. */
    readonly regexNotices: RegexNoticeEpisode;
  },
): Promise<string> {
  const target = editTargetFor(args.slot.role);
  if (target === null) {
    return args.content;
  }
  // A hostless room, or a disabled host standing as a departed one: a member's edit runs none of that host's
  // scripts, and the gather below never embeds on that host's encoder.
  const consent = await hostConsentOf(ctx, args.participants);
  if (consent.kind !== "consents") {
    return args.content;
  }
  const { chatId } = args;
  // The consent set for the persona read — the editor is a member of this room, so their own persona (and a
  // member-owned anchor) resolve exactly as they do on a turn. The present-and-enabled set, not the
  // presence-only one: a runOnEdit re-apply must agree with the live turn
  // path on the enabled axis too, or a disabled member's persona could re-resolve on every future edit even
  // after generation started refusing it (the same silently-dead-pin bug class, edit-triggered).
  const { hostUserId, consentSet: presentHumanUserIds } = consent;
  const model: TurnMacroContextArgs["model"] = args.slot.model ?? "";
  const characterIds = args.participants.flatMap((r) => {
    const actor = classifyParticipant(r);
    return actor?.kind === "character" ? [actor.characterId] : [];
  });
  const personaIds = args.editorPersonaId !== null ? [args.editorPersonaId] : [];
  const foreign = await deps.resolveForeignInputs({
    chatId,
    runAsUserId: hostUserId,
    anchorPersonaId: args.anchorPersonaId,
    presentHumanUserIds,
    humanSeats: humanSeatPersonasOf(args.participants, presentHumanUserIds),
    // The EDITOR is the triggering human; a runOnEdit re-apply binds `{{user}}` exactly as a turn does, to
    // the anchor human's seat persona, so the re-applied row matches the turn that authored it.
    trigger: { kind: "human", userId: args.editorUserId, personaId: args.editorPersonaId },
    voice: "anchor",
  });
  const scripts = resolveHostTierRegexScripts({
    ...(await ctx.resolveRegexSources({ ownerId: hostUserId, presetId: foreign.presetId ?? null, characterIds, chatId })),
    allow: args.regexAllow,
  }).filter((script) => script.runOnEdit);
  if (scripts.length === 0) {
    return args.content;
  }
  // An edit is the save pass with `edit` set: only a script that asked to run on edits runs.
  const call: RegexPassCall = { pass: "save", target, edit: true };
  const assembleContext = await ctx.gatherAssembleContext(
    // An edit's re-apply is a write the request commits whole, so only shutdown may end its gather, and retrieval
    // runs only when a script can read it, where a failure reads empty.
    {
      chatId,
      retrieval: regexCallReadsRetrieval(scripts, call) ? "degrade" : "none",
      signal: ctx.backgroundSignal,
      runAsUserId: hostUserId,
      model,
      characterIds,
      personaIds,
      timeZone: args.timeZone,
      prng: deps.prng,
      choicePicks: "stable",
    },
    foreign,
  );
  return ctx.openRegexPass().execute({
    text: args.content,
    scripts,
    call,
    ctx: deps.assembly.buildTurnMacroContext({ assembleCtx: assembleContext, model, chatId, random: deps.prng }),
    onScriptFailure: (err, script): void => {
      getLog(ctx.logger).warn({ err, target, findRegex: script.findRegex }, "chat: host-tier regex script failed on an edit re-apply (D53 watchdog)");
      args.regexNotices.note("edit_reapply", err, script, scripts);
    },
  });
}

/** One raw message_variants row (a slot's stored variant — the selected one or a swipe). */
type VariantRow = RetainedCanonCapturedView["contributions"]["variants"][number];

/** The variant row an APPEND-from-content-alone actually writes, as the stats builders read it. A rewrite's
 *  new variant is inserted from `{ content }` (`appendVariantStatements` → `variantEconomics`), so every
 *  economics column on it is NULL and its token provenance is `unrecorded` — it is a repair of settled prose,
 *  not a generation. Spelling that here rather than spreading the AUDITED variant is what keeps the live
 *  delta describing THE ROW WRITTEN: carrying the audited economics forward would credit its cost, tokens,
 *  cache and reasoning to a row that has none, and the rebuild — which reads the written row — would disagree
 *  by exactly that generation (the drift gate is the pin). */
function appendedVariantOf(audited: VariantRow, content: string, idx: number): VariantRow {
  return {
    ...audited,
    content,
    idx,
    reasoning: null,
    model: null,
    provider: null,
    tokensIn: null,
    tokensOut: null,
    tokenProvenance: "unrecorded",
    cacheReadTokens: null,
    cacheWriteTokens: null,
    costUsd: null,
    contextWindow: null,
    genStartedAt: null,
    genFinishedAt: null,
    metadata: null,
  };
}

function selectedVariantOf(slot: RetainedCanonCapturedView): VariantRow {
  const selected = slot.contributions.variants.find((variant) => variant.id === slot.selectedVariantId);
  if (selected === undefined) {
    throw new ChatNotFoundError(slot.chatId);
  }
  return selected;
}

// Every append describes the same captured selected-to-swipe swap; the new prose carries no generation economics.
function appendSelectedVariant(
  ctx: ChatContext,
  args: { readonly slot: RetainedCanonCapturedView; readonly content: string; readonly ownerId: UserId; readonly now: number },
): { readonly statements: BatchStmt[]; readonly deltas: StatsDelta[] } {
  const { slot, content, ownerId, now } = args;
  const variants = slot.contributions.variants;
  const replaced = selectedVariantOf(slot);
  const idx = variants.length;
  return {
    statements: appendVariantStatements(ctx.db, { messageId: slot.id, variantId: ctx.newMessageVariantId(), idx, now, variant: { content } }),
    deltas: [
      ...canonMessageDelta({ ownerId, sign: -1, now, row: canonRowOf(slot, replaced, idx) }),
      ...swipeVariantDelta({ ownerId, sign: 1, now, row: swipeRowOf(slot, replaced) }),
      ...canonMessageDelta({ ownerId, sign: 1, now, row: canonRowOf(slot, appendedVariantOf(replaced, content, idx), idx + 1) }),
    ],
  };
}

/**
 * FREEZE-AT-SELECTION (D129-F) — the swipe re-resolution the freeze provenance was stored for.
 *
 * THE DEFECT IT CLOSES, precisely. Volatile macros (`{{roll}}`/`{{random}}`/`{{pick}}`/the clock family) bake
 * once, at the first user turn, into the SELECTED variant of each greeting row (`freezeGreetingVolatiles`,
 * verbs/turn.ts — whose own comment names the hole: "A later swipe to an unfrozen alternate is not re-frozen —
 * there is no subsequent 'first turn' to catch it"). Swipe a greeting after that instant and the alternate has
 * never been through a freeze, so the literal `{{roll::1d20}}` ships to the model, and keeps shipping, forever.
 * Identity macros are NOT in this class and never were — they are re-emitted verbatim by the freeze registry
 * and re-resolve per view (`renderHistoryMacros`), which is why a persona rename already reaches every row.
 *
 * WHAT RUNS. The volatile freeze over the variant's PROVENANCE — `rawContent ?? content` (NULL raw means "no
 * distinct pre-transform text", the one-directional storage rule, so `content` IS the authored bytes) — with
 * the stored `macroFreezes` supplied as `frozenMacros`. That is the kit replay arm, and it is what makes this
 * safe to run on EVERY selection rather than only on virgin variants: an already-frozen variant replays its
 * own record positionally, reproduces its bytes exactly, and writes nothing. So A → B → A is byte-stable
 * (§13's swipe-determinism invariant) while B finally gets its bake.
 *
 * THE WINDOW GATE. Only once the chat HAS a user row. Before that instant the greeting window is open:
 * `freezeGreetingVolatiles` will catch the selection at the first turn anyway, and `setSeededGreeting` refuses
 * a frozen row (`greeting_frozen`) — so freezing early would silently close a host affordance that is supposed
 * to be open.
 *
 * Returns the write, or `null` when nothing changed (every non-greeting selection, every already-frozen
 * variant, every volatile-free body). The statement rides the SELECTION's own batch, so a pointer flip and the
 * bake it triggered can never half-land.
 */
async function freezeSelectedVariant(
  ctx: ChatContext,
  deps: EditDeps,
  args: {
    readonly chatId: ChatId;
    readonly slot: MessageView;
    readonly variant: VariantRow;
    readonly participants: Awaited<ReturnType<typeof loadParticipants>>;
    readonly anchorPersonaId: PersonaId | null;
    readonly selectorUserId: UserId;
    readonly selectorPersonaId: PersonaId | null;
    /** The selector's zone: a clock macro the bake resolves is written into canon as their time. */
    readonly timeZone: IanaTimeZone | undefined;
  },
): Promise<{ readonly statement: ReturnType<typeof freezeVariantContentStatement>; readonly content: string } | null> {
  // A user slot has exactly one variant (nothing to select between).
  if (args.slot.role !== "assistant") {
    return null;
  }
  // The bake gathers the room context on the host's account, so a hostless room, or a disabled host standing as a
  // departed one, takes the no-op arm, as the runOnEdit re-apply above does. Not a refusal: the selection lands.
  const consent = await hostConsentOf(ctx, args.participants);
  if (consent.kind !== "consents") {
    return null;
  }
  if (!(await loadHasUserMessage(ctx.db, args.chatId))) {
    return null;
  }
  // The consent set is the same enabled-axis narrowing the runOnEdit re-apply reads, so the greeting re-bake
  // agrees with the live turn and edit paths on who is still a valid foreign-persona consent.
  const { hostUserId, consentSet: presentHumanUserIdsForBake } = consent;
  const source = args.variant.rawContent ?? args.variant.content;
  const stored = macroFreezeRecordSchema.safeParse(args.variant.macroFreezes);
  const model: TurnMacroContextArgs["model"] = args.variant.model ?? "";
  const characterIds = args.participants.flatMap((r) => {
    const actor = classifyParticipant(r);
    return actor?.kind === "character" ? [actor.characterId] : [];
  });
  const foreign = await deps.resolveForeignInputs({
    chatId: args.chatId,
    runAsUserId: hostUserId,
    anchorPersonaId: args.anchorPersonaId,
    presentHumanUserIds: presentHumanUserIdsForBake,
    humanSeats: humanSeatPersonasOf(args.participants, presentHumanUserIdsForBake),
    // The SELECTOR is the triggering human — the same arm the runOnEdit re-apply passes for the editor. A
    // greeting's `{{user}}` is the ANCHOR either way (a null-stamped assistant row never borrows a live
    // seat's persona), so this binds the volatile-only pass, not the identity one.
    trigger: { kind: "human", userId: args.selectorUserId, personaId: args.selectorPersonaId },
    voice: "anchor",
  });
  const assembleContext = await ctx.gatherAssembleContext(
    {
      chatId: args.chatId,
      // The freeze renders through the volatile-only registry, which registers no retrieval macro.
      retrieval: "none",
      // A selection's bake is a write the request commits whole, so only shutdown may end its gather.
      signal: ctx.backgroundSignal,
      runAsUserId: hostUserId,
      model,
      characterIds,
      personaIds: args.selectorPersonaId !== null ? [args.selectorPersonaId] : [],
      timeZone: args.timeZone,
      prng: deps.prng,
      choicePicks: "stable",
    },
    foreign,
  );
  const freezes: MacroFreeze[] = [];
  const frozen = deps.assembly.freezeVolatileMacros(source, assembleContext, {
    random: deps.prng,
    freezes,
    ...(stored.success && stored.data.length > 0 ? { frozenMacros: stored.data } : {}),
  });
  // A degraded freeze is empty or partial text: the alternate keeps its unbaked body rather than lose it.
  if (frozen.degraded || frozen.text === args.variant.content) {
    return null;
  }
  return {
    statement: freezeVariantContentStatement(ctx.db, { variantId: args.variant.id, content: frozen.text, rawContent: source, macroFreezes: freezes }),
    content: frozen.text,
  };
}

/** `selectVariant` — author-or-host. Flips messages.selectedVariantId to a sibling swipe (a pointer move,
 *  never a content copy). The variant must belong to the slot else a leak-free NOT_FOUND. Emits variantSelected.
 *
 *  Not purely a pointer move since D129-F: a greeting alternate selected after the freeze window closed is
 *  BAKED in the same batch ({@link freezeSelectedVariant}) — see that function for why the write belongs here
 *  and why it is a no-op everywhere else. */
function createSelectVariant(ctx: ChatContext, deps: EditDeps): ClaimingVerb<"selectVariant"> {
  const emit = deps.emit;
  return async ({ principal, chatId, messageId, variantId, timeZone }: SelectVariantParams, claim: ClaimRoom) => {
    const slot = await loadRetainedSlotInChat(ctx, chatId, messageId);
    const membership = await requireAuthorOrHost(ctx, principal, chatId, slot.authorUserId);
    const owner = await loadVariantMessageId(ctx.db, variantId);
    if (owner !== messageId) {
      throw new ChatNotFoundError(chatId);
    }
    // Re-folds chats.runtime_variables for the new pointer in the same batch as the flip: the newly-selected
    // variant's delta replaces this slot's contribution, so a swipe to a variant that never set X rewinds X.
    const [currentDeltas, newDelta] = await Promise.all([loadVariableDeltas(ctx.db, chatId), loadVariantDelta(ctx.db, variantId)]);
    const postEntries = currentDeltas.map((e) => (e.messageId === messageId ? { seq: e.seq, delta: newDelta } : e));
    const statsDeltas: StatsDelta[] = [];
    const statements = [selectActiveVariantStatement(ctx.db, messageId, variantId), runtimeVariablesUpdateStatement(ctx.db, chatId, foldChain(postEntries))];
    // A selection flip changes what reconcileStats folds: push the same 4-part signed swap the engine's
    // append-variant arm proves (-old-as-message, +old-as-swipe, -new-as-swipe, +new-as-message).
    const now = ctx.now();
    const ownerId = principal.userId;
    const variants = slot.contributions.variants;
    const oldVariant = variants.find((v) => v.id === slot.selectedVariantId);
    const selected = variants.find((v) => v.id === variantId);
    const participants = await loadParticipants(ctx.db, chatId);
    // D129-F: bake the incoming variant's volatiles BEFORE the stats swap is measured, so the word/byte
    // delta counts the bytes the room actually gains — a bake that landed after the delta would leave the
    // rollup describing a body that never existed.
    const baked =
      selected === undefined
        ? null
        : await freezeSelectedVariant(ctx, deps, {
            chatId,
            slot,
            variant: selected,
            participants,
            anchorPersonaId: membership.chat.anchorPersonaId,
            selectorUserId: principal.userId,
            selectorPersonaId: membership.activePersonaId,
            timeZone,
          });
    if (baked !== null) {
      statements.push(baked.statement);
    }
    const newVariant = selected === undefined || baked === null ? selected : { ...selected, content: baked.content };
    if (oldVariant !== undefined && newVariant !== undefined) {
      const variantCount = variants.length;
      const swap: StatsDelta[] = [
        ...canonMessageDelta({
          ownerId,
          sign: -1,
          now,
          row: canonRowOf(slot, oldVariant, variantCount),
        }),
        ...swipeVariantDelta({ ownerId, sign: 1, now, row: swipeRowOf(slot, oldVariant) }),
        ...swipeVariantDelta({ ownerId, sign: -1, now, row: swipeRowOf(slot, newVariant) }),
        ...canonMessageDelta({
          ownerId,
          sign: 1,
          now,
          row: canonRowOf(slot, newVariant, variantCount),
        }),
      ];
      for (const delta of swap) {
        statsDeltas.push(delta);
      }
    }
    const claimed = await claim();
    await commitRetainedCanonStats(ctx, claimed, statements, { deltas: statsDeltas, sources: [slot], contributions: [slot.contributions] });
    const view = await reloadSlot(ctx, chatId, messageId);
    await emit({ type: "variantSelected", chatId, messageId, view });
    return await projectEditReturn(ctx, view, membership);
  };
}

/** `editMessage` — author-or-host. Overwrites the selected variant's content in place + stamps editedAt.
 *  Persist order: canon-purity strip, then the runOnEdit receive-tier regex re-apply, then the write.
 *  Emits messageEdited. */
function createEditMessage(ctx: ChatContext, deps: EditDeps): ClaimingVerb<"editMessage"> {
  return async ({ principal, chatId, messageId, content, timeZone }: EditMessageParams, claim: ClaimRoom) => {
    const slot = await loadRetainedSlotInChat(ctx, chatId, messageId);
    const membership = await requireAuthorOrHost(ctx, principal, chatId, slot.authorUserId);
    // A non-host edits the stripped view, so saving it would erase bytes they cannot read. The author test cannot
    // lift this: a host can write a hidden span into a member's own row.
    if (!viewerReadsHidden(membership) && stripHiddenSpans(slot.content).hadHidden) {
      throw new ChatOperationError(CHAT_OP_CODES.hiddenSpanEdit, `chat ${chatId}: this message holds content only the host can edit`);
    }
    const participants = await loadParticipants(ctx.db, chatId);
    const hostUserId = hostUserIdOf(participants);
    const purified = await purifyEditedContent(ctx, { hostUserId, slot, content });
    const regexNotices = createRegexNoticeEpisode();
    const clean = await applyRunOnEditRegex(ctx, deps, {
      chatId,
      slot,
      participants,
      anchorPersonaId: membership.chat.anchorPersonaId,
      editorUserId: principal.userId,
      editorPersonaId: membership.activePersonaId,
      content: purified,
      regexAllow: regexAllowOf(membership.chat.metadata),
      timeZone,
      regexNotices,
    });
    const now = ctx.now();
    const statsDeltas: StatsDelta[] = [];
    const statements = editMessageContentStatements(ctx.db, {
      messageId,
      variantId: slot.selectedVariantId,
      content: clean,
      editedAt: now,
      toolCalls: slot.toolCalls,
    });
    // A picture the edit newly cites is placed in the room only when the EDITOR owns it: a host editing a
    // member's row must not place that member's unplaced picture under the member's authorship.
    const linked = (await loadMessageAssetLinks(ctx.db, chatId, [messageId])).map((link) => link.assetId);
    const placed = await ownedCitedAssetIds(ctx, principal.userId, clean, linked);
    statements.push(
      ...insertMessageAssetStatements(ctx.db, {
        rows: placed.map((assetId) => ({ id: ctx.newMessageAssetId(), messageId, assetId })),
        origin: "attached",
        now,
      }),
    );
    // The net word/byte change rides the same batch as the edit, bucketed on the slot's original day.
    statsDeltas.push(
      editMessageDelta({
        ownerId: hostUserId ?? principal.userId,
        characterId: slot.characterId,
        role: slot.role,
        createdAt: slot.createdAt,
        oldContent: slot.content,
        newContent: clean,
        now,
      }),
    );
    const claimed = await claim();
    await commitRetainedCanonStats(ctx, claimed, statements, { deltas: statsDeltas, sources: [slot], contributions: [slot.contributions] });
    const view = await reloadSlot(ctx, chatId, messageId);
    await deps.emit({ type: "messageEdited", chatId, messageId, view });
    // Host-only on every delivery path (`stripChatEventForMember`), so a member's own edit tells only the host.
    for (const notice of regexNotices.take()) {
      await deps.emit({ type: "warning", chatId, ...notice });
    }
    return await projectEditReturn(ctx, view, membership);
  };
}

/**
 * `setSeededGreeting` — HOST-only. Steps a seeded greeting row onto another of its character card's
 * alternates (D166).
 *
 * WHY IT IS ITS OWN VERB and not an arm of `editMessage`: the two differ on every axis that matters. This one
 * is HOST-only where edit is author-or-host, it is WINDOWED where edit is always-on, and — the load-bearing
 * one — it takes an INDEX, so the content it writes is the card's own bytes rather than the caller's. Folding
 * it into edit would have meant a host-gated free-text path with a `greetingIndex` beside it, i.e. two
 * authorities and two content sources in one verb.
 *
 * THE THREE BELTS, all before any write:
 *  (a) the slot is a character-voiced ASSISTANT row in THIS chat — a user/system/narrator row has no card
 *      alternates to step among (`not_greeting_row`; a foreign/missing slot is the usual leak-free NOT_FOUND);
 *  (b) the room has NO user-role canon row — the first user turn is the FREEZE
 *      (`freezeGreetingVolatiles`, verbs/turn.ts) after which the greeting's volatile macros are baked into
 *      the variant, so stepping it would discard drawn values and rewrite settled canon (`greeting_frozen`);
 *  (c) the index resolves against the card, read under the HOST's ownership exactly as `startChat` seeded it
 *      (`greeting_alternate_not_found`).
 *
 * Card-authored text steps in place. Any other body survives as a swipe beside the selected card alternate.
 * Choosing an alternate is not an edit: the row keeps the edit stamp it already held, never a new one.
 */
function createSetSeededGreeting(ctx: ChatContext, emit: EmitDurableChatEventOp, saveGreetingTexts: SaveGreetingTexts): ClaimingVerb<"setSeededGreeting"> {
  return async ({ principal, chatId, messageId, greetingIndex }: SetSeededGreetingParams, claim: ClaimRoom) => {
    const membership = await requireHost(ctx, principal, chatId);
    const slot = await loadRetainedSlotInChat(ctx, chatId, messageId);
    if (!isSeededGreetingRow(slot)) {
      throw new ChatOperationError(CHAT_OP_CODES.notGreetingRow, `chat ${chatId}: only a seeded greeting row has alternates to step`);
    }
    if (await loadHasUserMessage(ctx.db, chatId)) {
      throw new ChatOperationError(CHAT_OP_CODES.greetingFrozen, `chat ${chatId}: the greeting froze at the first user turn`);
    }
    const participants = await loadParticipants(ctx.db, chatId);
    const hostUserId = hostUserIdOf(participants);
    if (hostUserId === null) {
      throw new ChatNotFoundError(chatId);
    }
    const card = await ctx.getCard({ ownerId: hostUserId, characterId: slot.characterId });
    const greetings = card?.greetings ?? [];
    if (greetings[greetingIndex] === undefined) {
      throw new ChatOperationError(CHAT_OP_CODES.greetingAlternateNotFound, `chat ${chatId}: greeting ${String(greetingIndex)} is not on this card`);
    }
    // Every alternate goes through the save pass from the card's text, so the one shown is compared and stepped as
    // stored, and the pass never runs again over text it already wrote.
    const room = { chatId, participants, anchorPersonaId: membership.chat.anchorPersonaId, regexAllow: regexAllowOf(membership.chat.metadata) };
    const saved = await saveGreetingTexts(
      room,
      greetings.map((greeting) => ({ characterId: slot.characterId, characterName: card?.name ?? "", text: greeting.text })),
    );
    const alternate = saved[greetingIndex]?.text ?? "";
    const now = ctx.now();
    // A greeting seeded before its scripts existed holds the card's own text, which steps in place as well.
    const cardWroteCurrent = saved.some((greeting) => greeting.text === slot.content) || greetings.some((greeting) => greeting.text === slot.content);
    const mutation = cardWroteCurrent
      ? {
          statements: editMessageContentStatements(ctx.db, {
            messageId,
            variantId: slot.selectedVariantId,
            content: alternate,
            editedAt: slot.editedAt,
            toolCalls: slot.toolCalls,
          }),
          deltas: [
            editMessageDelta({
              ownerId: hostUserId,
              characterId: slot.characterId,
              role: slot.role,
              createdAt: slot.createdAt,
              oldContent: slot.content,
              newContent: alternate,
              now,
            }),
          ],
        }
      : appendSelectedVariant(ctx, { slot, content: alternate, ownerId: hostUserId, now });
    const claimed = await claim();
    await commitRetainedCanonStats(ctx, claimed, mutation.statements, {
      deltas: mutation.deltas,
      sources: [slot],
      contributions: [retainOpenGreetingWindow(ctx.db, chatId, slot.contributions)],
    });
    const view = await reloadSlot(ctx, chatId, messageId);
    await emit({ type: cardWroteCurrent ? "messageEdited" : "variantSelected", chatId, messageId, view });
    return await projectEditReturn(ctx, view, membership);
  };
}

/**
 * `applyProseRewrite` — HOST-only. Lands an automation prose audit's CONFIRMED rewrite (C3) on the reply it
 * audited, as a NEW VARIANT of that slot, selected. See {@link ApplyProseRewriteParams} for why this is its
 * own verb rather than an arm of `editMessage`.
 *
 * THE TWO PINS, checked before anything is written and refusing without touching canon:
 *  (a) the slot's selected variant must still be the one the audit read (`rewrite_superseded` — the host
 *      swiped since the ask); and
 *  (b) that variant's bytes must still hash to what the audit read (`rewrite_stale` — the text changed).
 * Together they make the confirm a re-read gate: this door can land only on the exact body an audit was
 * written against, which is the whole reason a machine may be given a door into settled prose at all.
 *
 * THE WRITE IS AN APPEND, NOT AN EDIT, and that is the revert obligation: the audited variant stays as a
 * swipe, so undoing a confirmed rewrite is the swipe control the room already has — durable, unexpiring, and
 * nothing new to teach. Its stats are the SAME three-part swap the engine's own append-variant arm folds (the
 * old variant leaves the selected-message bucket and re-enters as a swipe; the new one enters as the selected
 * message), so a rebuild agrees with the live mirror column-for-column.
 *
 * NO REGEX RE-APPLY and NO self-label purify, deliberately, where `editMessage` runs both: those exist to
 * clean text a HUMAN just typed. This content is a machine's conservative repair of a body that already went
 * through the receive tier once on its own turn — re-running AI_OUTPUT over it would transform
 * already-transformed prose, and the audit's whole promise is that nothing changes except the flaw.
 */
function createApplyProseRewrite(ctx: ChatContext, emit: EmitDurableChatEventOp): ClaimingVerb<"applyProseRewrite"> {
  return async ({ principal, chatId, messageId, variantId, expectedContentHash, content }: ApplyProseRewriteParams, claim: ClaimRoom) => {
    const membership = await requireHost(ctx, principal, chatId);
    const slot = await loadRetainedSlotInChat(ctx, chatId, messageId);
    if (slot.selectedVariantId !== variantId) {
      throw new ChatOperationError(CHAT_OP_CODES.rewriteSuperseded, `chat ${chatId}: the audited variant is no longer the selected one`);
    }
    const audited = selectedVariantOf(slot);
    if (sha256Hex(audited.content) !== expectedContentHash) {
      throw new ChatOperationError(CHAT_OP_CODES.rewriteStale, `chat ${chatId}: the audited reply has changed since it was read`);
    }
    const mutation = appendSelectedVariant(ctx, { slot, content, ownerId: principal.userId, now: ctx.now() });
    const claimed = await claim();
    await commitRetainedCanonStats(ctx, claimed, mutation.statements, { deltas: mutation.deltas, sources: [slot], contributions: [slot.contributions] });
    const view = await reloadSlot(ctx, chatId, messageId);
    // `variantSelected` is the honest event: the slot gained a swipe AND its selection moved to it, which is
    // exactly what a manual swipe emits — so every live consumer already knows how to fold it.
    await emit({ type: "variantSelected", chatId, messageId, view });
    return await projectEditReturn(ctx, view, membership);
  };
}

/** `setMessageHidden` — author-or-host. Holds the slot out of assembly (or restores it) — a pure slot-flag
 *  write, no content change. Emits messageHidden. */
function createSetMessageHidden(ctx: ChatContext, emit: EmitDurableChatEventOp): ClaimingVerb<"setMessageHidden"> {
  return async ({ principal, chatId, messageId, hidden }: SetMessageHiddenParams, claim: ClaimRoom) => {
    const slot = await loadSlotInChat(ctx, chatId, messageId);
    const membership = await requireAuthorOrHost(ctx, principal, chatId, slot.authorUserId);
    await ctx.db.batch(batchMany([setMessageHiddenStatement(ctx.db, await claim(), messageId, hidden)]));
    const view = await reloadSlot(ctx, chatId, messageId);
    await emit({ type: "messageHidden", chatId, messageId, view, automationDepth: 0 });
    return await projectEditReturn(ctx, view, membership);
  };
}

const MAX_TOOL_CALL_EDIT_ATTEMPTS = 8;

function sameToolOccurrence(current: MessageView["toolCalls"][number] | undefined, selected: MessageView["toolCalls"][number]): boolean {
  return (
    current !== undefined &&
    current.callOrdinal === selected.callOrdinal &&
    current.name === selected.name &&
    current.arguments === selected.arguments &&
    current.result === selected.result
  );
}

function matchingEditableToolCalls(
  records: MessageView["toolCalls"],
  params: Pick<EditToolCallParams, "toolCallId" | "turnId" | "callOrdinal">,
): MessageView["toolCalls"] {
  return records.filter(
    (record) =>
      record.toolCallId === params.toolCallId &&
      record.turnId === params.turnId &&
      record.deleted !== true &&
      (params.callOrdinal === undefined || record.callOrdinal === params.callOrdinal),
  );
}

function editedToolCall(
  record: MessageView["toolCalls"][number],
  selected: MessageView["toolCalls"][number],
  action: EditToolCallParams["action"],
): MessageView["toolCalls"][number] {
  if (record.toolCallId !== selected.toolCallId || record.turnId !== selected.turnId || record.callOrdinal !== selected.callOrdinal) {
    return record;
  }
  switch (action) {
    case "hide":
      return { ...record, hidden: true };
    case "show":
      return { ...record, hidden: false };
    case "delete":
      return { ...record, deleted: true };
    default: {
      const exhausted: never = action;
      throw new DomainInternalFaultError(`unhandled tool edit ${JSON.stringify(exhausted)}`);
    }
  }
}

async function writeEditedToolCall(ctx: ChatContext, claim: RoomClaim, params: EditToolCallParams, selected: MessageView["toolCalls"][number]): Promise<void> {
  const { principal, chatId, messageId, variantId, action } = params;
  const update = (record: MessageView["toolCalls"][number]): MessageView["toolCalls"][number] => editedToolCall(record, selected, action);
  const hostRoles = PARTICIPANT_ROLES.filter((role) => permitsHost(ctx.can, principal, captureParticipantRole(role)));
  for (let attempt = 0; attempt < MAX_TOOL_CALL_EDIT_ATTEMPTS; attempt += 1) {
    const target = await loadSlotTarget(ctx.db, chatId, messageId);
    if (target === undefined) {
      throw new ChatNotFoundError(chatId);
    }
    await requireAuthorOrHost(ctx, principal, chatId, target.authorUserId);
    const occurrences = matchingEditableToolCalls(target.toolCalls, params);
    const current = occurrences[0];
    if (target.selectedVariantId !== variantId || occurrences.length !== 1 || !sameToolOccurrence(current, selected)) {
      throw new ChatOperationError(CHAT_OP_CODES.toolCallChanged, "This tool call is no longer on the active swipe.");
    }
    const snapshot = target.metadata.continuationTools;
    const metadata =
      snapshot === undefined
        ? target.metadata
        : {
            ...target.metadata,
            continuationTools: {
              ...snapshot,
              before: normalizeToolOrdinals(snapshot.before).map(update),
              after: normalizeToolOrdinals(snapshot.after).map(update),
              undone: continuationToolsAreUndone(snapshot, target.content),
            },
          };
    const continuation = metadata.continuationTools;
    const activeRecords = continuation?.undone === true ? continuation.before : continuation?.after;
    const records = activeRecords ?? target.toolCalls.map(update);
    const applied = await editToolCallsCasStatement(ctx.db, claim, {
      userId: principal.userId,
      hostRoles,
      messageId,
      variantId,
      records,
      metadata,
      expectedContent: target.content,
      expectedToolCalls: target.rawToolCalls,
      expectedMetadata: target.rawMetadata,
    });
    if (applied.length > 0) {
      return;
    }
  }
  throw new ChatOperationError(CHAT_OP_CODES.toolCallChanged, "This tool call changed while it was being updated.");
}

function createEditToolCall(ctx: ChatContext, emit: EmitDurableChatEventOp): ClaimingVerb<"editToolCall"> {
  return async (params: EditToolCallParams, claim: ClaimRoom) => {
    const { principal, chatId, messageId, variantId } = params;
    const initial = await loadSlotInChat(ctx, chatId, messageId);
    await requireAuthorOrHost(ctx, principal, chatId, initial.authorUserId);
    const matching = matchingEditableToolCalls(initial.toolCalls, params);
    const selected = matching[0];
    if (initial.selectedVariantId !== variantId || matching.length !== 1 || selected === undefined) {
      throw new ChatOperationError(CHAT_OP_CODES.toolCallChanged, "This tool call is no longer on the active swipe.");
    }
    await writeEditedToolCall(ctx, await claim(), params, selected);
    const view = await reloadSlot(ctx, chatId, messageId);
    await emit({ type: "messageEdited", chatId, messageId, view });
    const viewer = await requireParticipant(ctx, principal, chatId);
    if (isBelowHistoryFloor({ type: "messageEdited", chatId, messageId, view }, viewer.historyFloorSeq)) {
      throw new ChatNotFoundError(chatId);
    }
    return await projectEditReturn(ctx, view, viewer);
  };
}

/** Writes the selected variant's reasoning (text or null) + stamps editedAt. Shared by edit/clear. */
async function writeReasoning(
  ctx: ChatContext,
  emit: EmitDurableChatEventOp,
  args: {
    readonly claim: RoomClaim;
    readonly slot: RetainedCanonCapturedView;
    readonly ownerId: UserId;
    readonly reasoning: string | null;
    readonly event: "reasoningEdited" | "reasoningCleared";
    /** The gated caller's role — the §3.6 return belt's verdict axis (see the file header). */
    readonly viewer: { readonly role: ParticipantRoleState };
  },
): Promise<MessageView> {
  const { chatId } = args.claim;
  const now = ctx.now();
  const statsDeltas: StatsDelta[] = [];
  const statements = editReasoningStatements(ctx.db, {
    messageId: args.slot.id,
    variantId: args.slot.selectedVariantId,
    reasoning: args.reasoning,
    editedAt: now,
  });
  statsDeltas.push(
    editReasoningDelta({
      ownerId: args.ownerId,
      characterId: args.slot.characterId,
      role: args.slot.role,
      createdAt: args.slot.createdAt,
      model: args.slot.model,
      provider: args.slot.provider,
      oldReasoning: args.slot.reasoning,
      newReasoning: args.reasoning,
      now,
    }),
  );
  await commitRetainedCanonStats(ctx, args.claim, statements, { deltas: statsDeltas, sources: [args.slot], contributions: [args.slot.contributions] });
  const view = await reloadSlot(ctx, chatId, args.slot.id);
  await emit({ type: args.event, chatId, messageId: args.slot.id, view });
  return await projectEditReturn(ctx, view, args.viewer);
}

/** `editReasoning` — author-or-host. Overwrites the selected variant's reasoning text. Emits reasoningEdited. */
function createEditReasoning(ctx: ChatContext, emit: EmitDurableChatEventOp): ClaimingVerb<"editReasoning"> {
  return async ({ principal, chatId, messageId, reasoning }: EditReasoningParams, claim: ClaimRoom) => {
    const slot = await loadRetainedSlotInChat(ctx, chatId, messageId);
    const membership = await requireAuthorOrHost(ctx, principal, chatId, slot.authorUserId);
    const ownerId = principal.userId;
    const claimed = await claim();
    return await writeReasoning(ctx, emit, {
      claim: claimed,
      slot,
      ownerId,
      reasoning,
      event: "reasoningEdited",
      viewer: membership,
    });
  };
}

/** `clearReasoning` — author-or-host. Nulls the selected variant's reasoning. Emits reasoningCleared. */
function createClearReasoning(ctx: ChatContext, emit: EmitDurableChatEventOp): ClaimingVerb<"clearReasoning"> {
  return async ({ principal, chatId, messageId }: ClearReasoningParams, claim: ClaimRoom) => {
    const slot = await loadRetainedSlotInChat(ctx, chatId, messageId);
    const membership = await requireAuthorOrHost(ctx, principal, chatId, slot.authorUserId);
    const ownerId = principal.userId;
    const claimed = await claim();
    return await writeReasoning(ctx, emit, {
      claim: claimed,
      slot,
      ownerId,
      reasoning: null,
      event: "reasoningCleared",
      viewer: membership,
    });
  };
}

/** `deleteMessages` — gates each target's author independently, then deletes the set (variants cascade).
 *  Emits messagesDeleted. An empty set is an idempotent no-op. */
function createDeleteMessages(ctx: ChatContext, emit: EmitDurableChatEventOp): ClaimingVerb<"deleteMessages"> {
  return async ({ principal, chatId, messageIds }: DeleteMessagesParams, claim: ClaimRoom): Promise<void> => {
    if (messageIds.length === 0) {
      return;
    }
    const membership = await requireParticipant(ctx, principal, chatId);
    const slots = await Promise.all(messageIds.map((id) => loadMessageView(ctx.db, id)));
    for (const slot of slots) {
      if (slot === undefined || slot.chatId !== chatId) {
        throw new ChatNotFoundError(chatId);
      }
      assertAuthorOrHost(ctx.can, { principal, role: membership.role, authorUserId: slot.authorUserId }, chatId);
    }
    // Before the retained-owner read below, which counts only claimed rooms.
    const claimed = await claim();
    // Each removed slot's selected-variant contribution + its non-selected swipes are subtracted in the
    // same batch as the delete. Rows are read before the delete lands.
    const now = ctx.now();
    const ownerId = principal.userId;
    const contributions = await readRetainedCanonContributions(ctx.db, chatId, messageIds);
    const scope = { chatIds: [chatId], messageIds };
    const groups = await loadGenerationObservationsForRemoval(ctx, scope);
    const statements: BatchStmt[] = [];
    const statsDeltas: StatsDelta[] = [];
    statements.push(deleteMessagesStatement(ctx.db, claimed, messageIds));
    for (const slot of contributions.slots) {
      const variants = contributions.variants.filter((variant) => variant.messageId === slot.id);
      const selected = variants.find((variant) => variant.id === slot.selectedVariantId) ?? null;
      statsDeltas.push(...canonMessageDelta({ ownerId, row: canonRowOf(slot, selected, variants.length), sign: -1, now }));
      for (const variant of variants.filter((candidate) => candidate.id !== slot.selectedVariantId)) {
        statsDeltas.push(...swipeVariantDelta({ ownerId, row: swipeRowOf(slot, variant), sign: -1, now }));
      }
    }
    // Re-folds chats.runtime_variables over the chain minus the deleted slots, in the same batch as the delete.
    // A standalone (out-of-turn) delta entry carries `messageId === null` — never a deleted slot, so it survives.
    const remainingDeltas = (await loadVariableDeltas(ctx.db, chatId)).filter((e) => e.messageId === null || !messageIds.includes(e.messageId));
    statements.push(runtimeVariablesUpdateStatement(ctx.db, chatId, foldChain(remainingDeltas)));
    const prepared = await prepareRetainedCanonStats(ctx, chatId, statsDeltas, {
      sources: slots.filter((slot) => slot !== undefined),
      contributions: [contributions],
    });
    const retainedScope = { ...scope, chatPredicate: prepared.predicate };
    statements.unshift(...generationObservationRemovalStatements(ctx, retainedScope, groups));
    appendStatsDeltas(ctx, statements, prepared.deltas);
    await commitGenerationObservationRemoval(ctx, retainedScope, groups, statements);
    await emit({ type: "messagesDeleted", chatId, messageIds: [...messageIds], automationDepth: 0 });
    // Best-effort audit after the destructive write lands: no phantom row for a refused delete.
    await ctx.audit(
      {
        actorUserId: principal.userId,
        action: "chat.deleteMessages",
        entityType: "chat",
        entityId: chatId,
        metadata: { messageIds: [...messageIds] },
      },
      now,
    );
  };
}

/** The re-sequence plan: parks the affected block above the canon head, then stamps each block member its
 *  final seq (reusing its own vacated seq slots). Null means no movement (already in position). */
interface ResequencePlan {
  readonly parkLo: number;
  readonly parkHi: number;
  readonly by: number;
  readonly assignments: readonly { readonly id: MessageId; readonly seq: number }[];
}

/** Computes the {@link ResequencePlan} for moving movingId so its seq becomes (clamped) toSeq. Only the
 *  contiguous block between the old and new position is permuted; existing seq values are reused. */
function planResequence(ordered: readonly { readonly id: MessageId; readonly seq: number }[], movingId: MessageId, toSeq: number): ResequencePlan | null {
  const moving = ordered.find((m) => m.id === movingId);
  if (moving === undefined) {
    return null;
  }
  const remaining = ordered.filter((m) => m.id !== movingId);
  // Moving down lands after the slot currently at toSeq; moving up lands before it. Clamped to the valid span.
  const movingDown = toSeq > moving.seq;
  let insertPos = remaining.filter((m) => (movingDown ? m.seq <= toSeq : m.seq < toSeq)).length;
  insertPos = Math.max(0, Math.min(insertPos, remaining.length));
  const newOrder = [...remaining.slice(0, insertPos), moving, ...remaining.slice(insertPos)];
  // The affected block = the contiguous index span where the order actually changed.
  let lo = 0;
  while (lo < ordered.length && ordered[lo]?.id === newOrder[lo]?.id) {
    lo += 1;
  }
  let hi = ordered.length - 1;
  while (hi >= 0 && ordered[hi]?.id === newOrder[hi]?.id) {
    hi -= 1;
  }
  if (lo > hi) {
    return null;
  }
  const maxSeq = ordered.at(-1)?.seq ?? 0;
  const slotSeqs = ordered.slice(lo, hi + 1).map((m) => m.seq);
  const assignments = newOrder.slice(lo, hi + 1).flatMap((m, i) => {
    const seq = slotSeqs[i];
    return seq !== undefined ? [{ id: m.id, seq }] : [];
  });
  // parkHi is the block's own last seq, not the chat maxSeq, since only the affected block is lifted +
  // re-stamped; by = maxSeq + 1 still parks the block strictly above every existing seq.
  return { parkLo: slotSeqs[0] ?? 0, parkHi: slotSeqs.at(-1) ?? 0, by: maxSeq + 1, assignments };
}

/** `moveMessage` — host-only. Reorders a slot to a new seq position via a parked, collision-free
 *  re-sequence. Refused (`locked`) while a turn is in flight: a running turn reads and appends canon by seq, so a
 *  reorder under it would land mid-generation. Refused (`move_lifts_strike`) when the move would take a struck turn
 *  out of its memory strike, since a strike covers whatever sits between its endpoints by seq. Emits
 *  messagesReordered. A no-op move emits nothing. */
function createMoveMessage(ctx: ChatContext, emit: EmitDurableChatEventOp, activeTurns: ActiveTurns): ClaimingVerb<"moveMessage"> {
  return async ({ principal, chatId, messageId, toSeq }: MoveMessageParams, claim: ClaimRoom): Promise<void> => {
    await requireHost(ctx, principal, chatId);
    if (activeTurns.countActive(chatId) > 0) {
      throw new ChatOperationError(CHAT_OP_CODES.locked, `chat ${chatId}: a turn is in flight; wait for it to finish before reordering`);
    }
    await loadSlotInChat(ctx, chatId, messageId);
    const ordered = await loadMessageSeqs(ctx.db, chatId);
    const plan = planResequence(ordered, messageId, toSeq);
    if (plan === null) {
      return;
    }
    // Maps each message to its post-move seq, then re-folds the selected-variant deltas through that
    // permutation so chats.runtime_variables reflects the new order.
    const newSeqById = new Map<MessageId, number>(ordered.map((m) => [m.id, m.seq]));
    for (const a of plan.assignments) {
      newSeqById.set(a.id, a.seq);
    }
    const before = new Map<MessageId, number>(ordered.map((m) => [m.id, m.seq]));
    if (await ctx.memoryStrikes.reorderLiftsStrike({ chatId, before, after: newSeqById })) {
      throw new ChatOperationError(
        CHAT_OP_CODES.moveLiftsStrike,
        `chat ${chatId}: this move would take a struck turn out of its memory strike; restore the strike first`,
      );
    }
    const deltas = await loadVariableDeltas(ctx.db, chatId);
    // A standalone (out-of-turn) delta (`messageId === null`) is not reordered — it keeps its stamped seq.
    const refolded = foldChain(deltas.map((e) => ({ seq: e.messageId === null ? e.seq : (newSeqById.get(e.messageId) ?? e.seq), delta: e.delta })));
    const claimed = await claim();
    await ctx.db.batch(
      batchMany([
        shiftSeqRangeStatement(ctx.db, claimed, { lo: plan.parkLo, hi: plan.parkHi, by: plan.by }),
        ...plan.assignments.map((a) => setMessageSeqStatement(ctx.db, claimed, a.id, a.seq)),
        ctx.memoryStrikes.restampSeqsAfterReorder(chatId),
        runtimeVariablesUpdateStatement(ctx.db, chatId, refolded),
      ]),
    );
    await emit({ type: "messagesReordered", chatId });
  };
}

/** `duplicateMessage` — author-or-host. Copies the slot's attribution + its selected variant's content/
 *  economics to a fresh tail slot. Refused (`locked`) while a turn is in flight: the copy would land inside the
 *  live turn's output and the room would read it as that turn's reply. Emits messageCommitted. */
function createDuplicateMessage(ctx: ChatContext, emit: EmitDurableChatEventOp, activeTurns: ActiveTurns): ClaimingVerb<"duplicateMessage"> {
  return async ({ principal, chatId, messageId }: DuplicateMessageParams, claim: ClaimRoom) => {
    const slot = await loadRetainedSlotInChat(ctx, chatId, messageId);
    const membership = await requireAuthorOrHost(ctx, principal, chatId, slot.authorUserId);
    if (activeTurns.countActive(chatId) > 0) {
      throw new ChatOperationError(CHAT_OP_CODES.locked, `chat ${chatId}: a turn is in flight; wait for it to finish before duplicating`);
    }
    const source = selectedVariantOf(slot);
    const sourceMetadata = parseVariantMetadata(source.metadata);
    const metadata =
      sourceMetadata.usageLegs === undefined && sourceMetadata.providerMetadata === undefined
        ? null
        : {
            ...(sourceMetadata.usageLegs === undefined ? {} : { usageLegs: sourceMetadata.usageLegs }),
            ...(sourceMetadata.providerMetadata === undefined ? {} : { providerMetadata: sourceMetadata.providerMetadata }),
          };
    const claimed = await claim();
    // Two concurrent duplicates read the same head; the loser re-allocates its seq and mints fresh ids.
    const view = await retryLostCanonHead(ctx.db, claimed, async (seq) => {
      const params = {
        messageId: ctx.newMessageId(),
        variantId: ctx.newMessageVariantId(),
        chatId,
        seq,
        role: slot.role,
        // The kind decides whether the row reaches the prompt and how a narrator row renders.
        kind: slot.kind,
        authorUserId: slot.authorUserId,
        characterId: slot.characterId,
        personaId: slot.personaId,
        excludedFromPrompt: slot.excludedFromPrompt,
        now: ctx.now(),
        variant: {
          content: slot.content,
          reasoning: slot.reasoning,
          model: slot.model,
          provider: slot.provider,
          tokensIn: slot.tokensIn,
          tokensOut: slot.tokensOut,
          tokenProvenance: slot.tokenProvenance,
          cacheReadTokens: slot.cacheReadTokens,
          cacheWriteTokens: slot.cacheWriteTokens,
          costUsd: slot.costUsd,
          costProvenance: source.costProvenance,
          costDetails: source.costDetails,
          servedModel: source.servedModel,
          tokenDetails: source.tokenDetails,
          responseCache: source.responseCache ?? undefined,
          metadata,
          contextWindow: slot.contextWindow,
          genStartedAt: source.genStartedAt,
          genFinishedAt: source.genFinishedAt,
          ttftMs: slot.ttftMs,
          finishReason: slot.finishReason,
          stopReason: slot.stopReason,
          terminalReason: slot.terminalReason,
        },
      };
      // The dup is a fresh single-variant tail slot whose economics are copied from the source's selected
      // variant, so a rebuild folds the copy too; mirrored live to keep live == rebuild.
      const statsDeltas: StatsDelta[] = [];
      const statements = insertCanonMessageStatements(ctx.db, params);
      // The copy carries the source slot's links for the pictures its copied body cites: they are the render
      // grant for members and the room's placement of the picture for the model.
      const cited = assetIdsInContent(slot.content);
      const links = (await loadMessageAssetLinks(ctx.db, chatId, [slot.id])).filter((link) => cited.includes(link.assetId));
      for (const [origin, rows] of Map.groupBy(links, (link) => link.origin)) {
        const copies = rows.map((link) => ({ id: ctx.newMessageAssetId(), messageId: params.messageId, assetId: link.assetId }));
        statements.push(...insertMessageAssetStatements(ctx.db, { rows: copies, origin, now: params.now }));
      }
      const ownerId = principal.userId;
      statsDeltas.push(
        ...canonMessageDelta({
          ownerId,
          sign: 1,
          now: params.now,
          row: {
            characterId: slot.characterId,
            role: slot.role,
            createdAt: params.now,
            content: slot.content,
            tokensIn: slot.tokensIn,
            tokensOut: slot.tokensOut,
            tokenProvenance: slot.tokenProvenance,
            costUsd: slot.costUsd,
            costProvenance: slot.costProvenance,
            cacheReadTokens: slot.cacheReadTokens,
            cacheWriteTokens: slot.cacheWriteTokens,
            contextWindow: slot.contextWindow,
            genStartedAt: params.variant.genStartedAt,
            genFinishedAt: params.variant.genFinishedAt,
            model: slot.model,
            provider: slot.provider,
            reasoning: slot.reasoning,
            metadata,
            selectedIdx: 0,
            variantCount: 1,
          },
        }),
      );
      await commitRetainedCanonStats(ctx, claimed, statements, { deltas: statsDeltas, sources: [slot], contributions: [slot.contributions] });
      return buildCommittedMessageView(params);
    });
    await emit({ type: "messageCommitted", chatId, messageId: view.id, view });
    await ctx.emitChatChanged(chatId);
    return await projectEditReturn(ctx, view, membership);
  };
}

// One slot's signed contribution under a voice: the owner, timeline and model grains cancel across the two signs,
// so only the character grain moves.
function voicedSlotDeltas(
  args: { readonly ownerId: UserId; readonly slot: MessageView; readonly variants: readonly VariantRow[]; readonly now: number },
  characterId: CharacterId | null,
  sign: 1 | -1,
): readonly StatsDelta[] {
  const { ownerId, slot, variants, now } = args;
  const voiced = { ...slot, characterId };
  const selected = variants.find((variant) => variant.id === slot.selectedVariantId) ?? null;
  return [
    ...canonMessageDelta({ ownerId, sign, now, row: canonRowOf(voiced, selected, variants.length) }),
    ...variants.filter((variant) => variant !== selected).flatMap((variant) => swipeVariantDelta({ ownerId, sign, now, row: swipeRowOf(voiced, variant) })),
  ];
}

/**
 * `reattributeMessages` — host-only. Re-voices ordinary assistant replies onto a character holding a PRESENT seat of
 * this room. Emits one messageEdited per slot that changed voice; a repeated id or an unchanged voice is no extra work.
 *
 * SECURITY: every name and avatar producer resolves a stamped id without a roster check, so a stamp this verb accepts
 * publishes that card's identity to the room. A stranger's id, a nonexistent id and a removed seat therefore get one
 * leak-free NOT_FOUND. A removed seat is refused until the host re-adds it; a slot may still leave a removed voice.
 * The read below only picks that refusal: the gate is the fence term, in the same batch as the stamp, so a seat
 * removed after this read refuses the write as a stale capture.
 */
function createReattributeMessages(ctx: ChatContext, emit: EmitDurableChatEventOp, activeTurns: ActiveTurns): ClaimingVerb<"reattributeMessages"> {
  return async ({ principal, chatId, messageIds, characterId }: ReattributeMessagesParams, claim: ClaimRoom): Promise<void> => {
    await requireHost(ctx, principal, chatId);
    // A regenerate in flight was voiced before this stamp and would commit its variant onto the re-voiced slot.
    if (activeTurns.countActive(chatId) > 0) {
      throw new ChatOperationError(CHAT_OP_CODES.locked, `chat ${chatId}: a turn is in flight; wait for it to finish before re-voicing`);
    }
    if (messageIds.length === 0) {
      return;
    }
    if (!(await isCharacterSeated(ctx.db, chatId, characterId))) {
      throw new ChatNotFoundError(chatId);
    }
    const contributions = await readRetainedCanonContributions(ctx.db, chatId, messageIds);
    const { views } = contributions;
    if (views.length !== new Set(messageIds).size) {
      throw new ChatNotFoundError(chatId);
    }
    if (!views.every(isReattributableReply)) {
      throw new ChatOperationError(CHAT_OP_CODES.notReattributableMessage, `chat ${chatId}: only an ordinary assistant reply takes a character voice`);
    }
    const moved = views.filter((slot) => slot.characterId !== characterId);
    if (moved.length === 0) {
      return;
    }
    const claimed = await claim();
    const now = ctx.now();
    const deltas = moved.flatMap((slot) => {
      const args = { ownerId: principal.userId, slot, variants: contributions.variants.filter((variant) => variant.messageId === slot.id), now };
      return [...voicedSlotDeltas(args, slot.characterId, -1), ...voicedSlotDeltas(args, characterId, 1)];
    });
    const statements = [
      reattributeMessagesStatement(
        ctx.db,
        chatId,
        moved.map((slot) => slot.id),
        characterId,
      ),
    ];
    await commitRetainedCanonStats(ctx, claimed, statements, {
      deltas,
      sources: moved,
      contributions: [contributions],
      admission: presentCharacterSeatFence(chatId, characterId),
    });
    const reloaded = await Promise.all(moved.map((slot) => loadMessageView(ctx.db, slot.id)));
    await Promise.all(reloaded.flatMap((view) => (view !== undefined ? [emit({ type: "messageEdited", chatId, messageId: view.id, view })] : [])));
  };
}

/** The `reattributePersona` SCOPE resolver: which slots the caller means. The `messages` arm is taken at its
 *  word (the verb's four belts then vet every id); the `mine` arm is resolved from the db by a predicate that
 *  can only ever yield the CALLER's own user rows in THIS chat — which is why the bulk arm needs no extra
 *  permission surface. Membership is already resolved by the caller. */
async function resolveReattributeTargets(ctx: ChatContext, chatId: ChatId, authorUserId: UserId, scope: ReattributeScope): Promise<readonly MessageId[]> {
  if (scope.kind === "messages") {
    return scope.messageIds;
  }
  return await loadAuthoredUserMessageIds(ctx.db, chatId, authorUserId, scope.fromSeq);
}

/** `reattributePersona` — author-or-host per targeted row. Re-stamps messages.personaId for a set of
 *  user-role slots. Four belts, all validated before any write: (a) belongs to chatId, (b) is a user row
 *  with a non-null author, (c) clears the per-slot author-or-host gate, and (d) targets a persona owned by
 *  that row's author. Emits one messageEdited per re-stamped slot. An empty set is a no-op.
 *
 *  The `mine` SCOPE arm resolves the id set server-side (`loadAuthoredUserMessageIds` — the caller's own user
 *  rows, optionally floored at a seq) and then runs the SAME four belts and the SAME stamp-only write: one
 *  path, so the bulk arm cannot drift from the per-row arm's guarantees. Its rows are the caller's own, so
 *  belt (c) is satisfied by construction — the arm widens REACH (past the client's old 100-message window),
 *  never AUTHORITY. Nothing else is touched: content stays raw (D51 — identity macros resolve live off the
 *  stamp), and rpg snapshots / memory digests / exports are not this verb's rows. */
function createReattributePersona(ctx: ChatContext, emit: EmitDurableChatEventOp): ClaimingVerb<"reattributePersona"> {
  return async ({ principal, chatId, scope, personaId }: ReattributePersonaParams, claim: ClaimRoom): Promise<void> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const messageIds = await resolveReattributeTargets(ctx, chatId, principal.userId, scope);
    if (messageIds.length === 0) {
      return;
    }
    const slots = await Promise.all(messageIds.map((id) => loadMessageView(ctx.db, id)));
    // Belts (a)-(c), synchronous per slot; collect each row's author for the ownership belt (d) below.
    const authorIds: UserId[] = [];
    for (const slot of slots) {
      if (slot === undefined || slot.chatId !== chatId) {
        throw new ChatNotFoundError(chatId);
      }
      if (slot.role !== "user" || slot.authorUserId === null) {
        throw new ChatOperationError(CHAT_OP_CODES.notUserMessage, `chat ${chatId}: only a user message carries an authoring persona`);
      }
      assertAuthorOrHost(ctx.can, { principal, role: membership.role, authorUserId: slot.authorUserId }, chatId);
      authorIds.push(slot.authorUserId);
    }
    // Belt (d): the target persona must be owned by each targeted row's author, checked once per distinct author.
    const distinctAuthors = [...new Set(authorIds)];
    const ownership = await Promise.all(distinctAuthors.map((ownerId) => ctx.verifyPersonaOwned({ ownerId, personaId })));
    if (ownership.some((owned) => !owned)) {
      throw new ChatOperationError(CHAT_OP_CODES.notPersonaOwner, `chat ${chatId}: the target persona must be owned by the message author`);
    }
    await ctx.db.batch(batchMany([reattributePersonaStatement(ctx.db, await claim(), messageIds, personaId)]));
    const views = await Promise.all(messageIds.map((id) => loadMessageView(ctx.db, id)));
    await Promise.all(views.flatMap((view) => (view !== undefined ? [emit({ type: "messageEdited", chatId, messageId: view.id, view })] : [])));
  };
}

/** CLAIM-BEFORE-EDIT, handed once to every verb of the bundle (D166 -- a hand-edited room is a room the
 *  user did something with, and losing it to the reaper is the worse failure).
 *
 *  The ordering invariant needs the claim AFTER every refusal (a stranger or a refused request must not flip
 *  a room's visibility) and BEFORE the write (the claim replays the creation stats over the canon present at
 *  claim -- after the write, the edited row would be counted by both the replay and the verb's own diff
 *  delta). Only the verb knows where its refusals end, so the wrapper runs the membership guard every edit
 *  verb shares and hands the verb its room's claim; each verb calls it after its own checks, right before
 *  its first write, and a verb that writes nothing never claims. */
function claiming<P extends { readonly principal: EditMessageParams["principal"]; readonly chatId: ChatId }, R>(
  ctx: ChatContext,
  claimChat: ClaimChatOp,
  verb: (params: P, claim: ClaimRoom) => Promise<R>,
): (params: P) => Promise<R> {
  return async (params: P): Promise<R> => {
    const { admission } = await requireParticipant(ctx, params.principal, params.chatId);
    return await verb(params, () => claimChat(admission));
  };
}

/** The canon-edit verb bundle the composition root spreads into the full service. */
export function createEdit(ctx: ChatContext, deps: EditDeps): EditVerbs {
  const { emit, claimChat } = deps;
  const claim = <P extends { readonly principal: EditMessageParams["principal"]; readonly chatId: ChatId }, R>(
    verb: (params: P, claim: ClaimRoom) => Promise<R>,
  ): ((params: P) => Promise<R>) => claiming(ctx, claimChat, verb);
  return {
    selectVariant: claim(createSelectVariant(ctx, deps)),
    editMessage: claim(createEditMessage(ctx, deps)),
    setSeededGreeting: claim(createSetSeededGreeting(ctx, emit, deps.saveGreetingTexts)),
    applyProseRewrite: claim(createApplyProseRewrite(ctx, emit)),
    setMessageHidden: claim(createSetMessageHidden(ctx, emit)),
    editToolCall: claim(createEditToolCall(ctx, emit)),
    deleteMessages: claim(createDeleteMessages(ctx, emit)),
    editReasoning: claim(createEditReasoning(ctx, emit)),
    clearReasoning: claim(createClearReasoning(ctx, emit)),
    moveMessage: claim(createMoveMessage(ctx, emit, deps.activeTurns)),
    duplicateMessage: claim(createDuplicateMessage(ctx, emit, deps.activeTurns)),
    reattributeMessages: claim(createReattributeMessages(ctx, emit, deps.activeTurns)),
    reattributePersona: claim(createReattributePersona(ctx, emit)),
  };
}
