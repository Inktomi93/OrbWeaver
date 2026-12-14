// Turn-running front doors: gate → resolve the identity triple → resolve the connection → build the one
// immutable assemble ctx → arbitrate the speaker(s) → drive the round (per-turn-locked) → return the outcome.
// Group-ness is data (roster size + arbitration), never a branch — solo is a roster-of-1 through the same path.
// The triple is never callerUserId: caller is principal.userId, the frozen host supplies funderUserId and
// runAsUserId, and triggeredBy is the responsible human (caller for direct send; chain starter for auto-mode).
//
// One createTurn(ctx, deps) factory bundles: round-driving/control verbs send/forceCharacterTurn/abort, plus
// the auxiliary single-speaker turns swipe/continueTurn(+undo/revert)/impersonate/generate. Every generating
// verb threads the active-turns abort signal into the engine and its `guided` steer into GATHER→BUILD.
// The CLOCK RULING: time macros read the zone the viewer's browser reported with the request, and a send's
// follow-ups inherit it. A turn with no viewer reads its caller's ruled zone (an automation rule's own clock)
// or UTC; a deferred drain reads the zone its sender reported at defer time. The server's zone is no user's.
//
// WAIT FOR EVERYONE (`GroupConfig.waitForEveryone`). In that mode a send commits its line and starts the round only
// when `humansYetToWrite` is empty, so the reply comes once every present human has written since the last reply.
// - Present is the consent set `loadRoom` reads: seated (leftSeq null) and enabled. Online and idle do not count:
//   presence drops on a tab switch or a sleeping phone, and skipping a person for that fires the reply without the
//   very person the mode waits for. A member who stepped away is waited on until someone releases early.
// - When two last lines land together, only the send whose line is still the canon tail runs the round, so the
//   room gets one reply.
// - Any present member releases early through `replyToTail`, the action of the line under the composer.
// - A leave or a kick recounts: when the remaining humans have all written, `createReleaseWaitingRound` runs the
//   round as the last writer's, through the deferred-round path, and a dark host defers it as a send would.
//
// ONE OWED ROUND PER TAIL. Every member is offered the release at once, so two presses, or a press racing the last
// writer's send, must not answer one line twice. The release and the leave recount take the room's reply claim
// (`TurnDeps.replyClaims`) before they read the tail, a wait-mode send takes it once its tail check says it fires, and
// whoever finds it taken stands down: the holder's round answers the room. Under the claim a release re-reads canon and runs only on a user tail with no
// reply queued (`pending_turns`) and no turn in flight (`activeTurns`), so a press after the reply landed is a no-op.
// A member's release while the host is dark defers exactly as that member's send would, so it never spends the dark
// host's connection; the queued row then makes every later press a no-op until the drain answers the line once.
// A Stop on that queued reply settles the debt, with or without kept text (D332): nothing is queued again, billed or
// failed at a host handoff. A fault, a stale abort or a shutdown before any text is not a Stop and leaves the row
// queued; a shutdown after text keeps the text as the reply, which settles the debt (D332).
// `generate` stays lock-free and unclaimed: the wand and the empty send ask for an extra reply on purpose.
// - swipe, continueTurn, impersonate, forceCharacterTurn and the auto-chain do not wait. A swipe or continue keeps
//   the last reply as the last assistant row, so the count holds; a forced reply resets it like any reply.
// - The policy and output still decide who speaks once a round starts. The mode decides only when it starts.

import { ASSET_LIST_LIMIT_MAX } from "@orb/contracts/assets";
import type {
  AssembleContext,
  ChatMetadata,
  ClaimChatOp,
  GatherTurnContextArgs,
  GetMembership,
  GroupConfig,
  GuidedSteer,
  ImpersonateStreamDelta,
  MacroFreezeRecord,
  MacroSlice,
  MessageView,
  PlainChatWarningCode,
  RequestTurnOp,
  RequestTurnParams,
  RoomAdmission,
  RoomClaim,
  SmartPicker,
  SpeakerRef,
  TurnGlobalVariables,
  TurnKind,
  TurnOutcome,
  UserMacroDraws,
} from "@orb/contracts/chat";
import { ATTACHMENT_FALLBACK_ALT, AUTOMATION_DEPTH_HARD_CAP, buildIdentityNameContext, DEFAULT_GROUP_CONFIG, humansYetToWrite } from "@orb/contracts/chat";
import type { ParticipantRoleState, Principal } from "@orb/contracts/identity";
import type { NotificationEvent } from "@orb/contracts/notifications";
import type { GenerationType, GuidedImpersonatePerson, UserMacroSpec, UserMacroValues } from "@orb/contracts/preset";
import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import { resolveProseText } from "@orb/contracts/prose";
import { batchMany, isConstraintViolation } from "@orb/db/query";
import type { ChatTool, Resolved } from "@orb/inference";
import { ProviderError, resolveSideGenSampling } from "@orb/inference";
import { createCelMeter } from "@orb/kit/cel";
import type { HiddenSpanStreamScrubber } from "@orb/kit/content";
import { tokenizeContent } from "@orb/kit/content";
import { DomainError, DomainInternalFaultError } from "@orb/kit/errors";
import type { AssetId, CharacterId, ChatId, ChatTurnId, ConsentingHostId, MessageId, ModelId, PendingTurnId, PersonaId, UserId } from "@orb/kit/ids";
import type { MacroFreeze, MacroRegistry, RandomSource } from "@orb/kit/macro";
import { DEFAULT_PERSONA_NAME } from "@orb/kit/persona";
import { foreignLabelStops } from "@orb/kit/speaker-label";
import type { IanaTimeZone } from "@orb/kit/time";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import type { Logger } from "#foundation/observability";
import { getLog, withRequestSpan } from "#foundation/observability";
import type { ChatAssemblyOps } from "../assembly/ops.ts";
import type { chatTurnEngineOps } from "../context.ts";
import type { ActiveTurnHandle, ActiveTurns } from "../contract/active-turns.ts";
import type { ArbiterCandidate, AutoModeResult, SmartArbitrationResult, SpeakerCandidate, TranscriptLine } from "../contract/arbitration.ts";
import type { TurnUserMacros, UserMacroDefGroup } from "../contract/assembly-macros.ts";
import type { ChatContext, ChatRpgGatherResult, ChatServiceDeps } from "../contract/context.ts";
import type { DelayOp, EmitDurableChatEventOp } from "../contract/engine-context.ts";
import { CHAT_OP_CODES, ChatHostWithoutConsentError, ChatNotFoundError, ChatOperationError } from "../contract/errors.ts";
import type { ChatBehaviorInputs, ForeignInputs, HumanSeatPersona, ResolveForeignInputsOp, TurnTrigger, TurnVoice } from "../contract/foreign.ts";
import { DEFAULT_CHAT_BEHAVIOR } from "../contract/foreign.ts";
import type { SendRegexSink } from "../contract/gather.ts";
import type { HandoffBarrier } from "../contract/handoff-barrier.ts";
import type { MemoryConfig, MemoryRecallInputs } from "../contract/memory.ts";
import type {
  AbortParams,
  CommitMessageParams,
  ContinueTurnParams,
  ForceCharacterTurnParams,
  GenerateParams,
  ImpersonateStreamParams,
  ReplyToTailParams,
  RevertContinueParams,
  SendParams,
  SwipeParams,
  UndoContinueParams,
} from "../contract/params.ts";
import type { DrainDeferredTurnsScope, DrainReport, RegexNoticeEpisode, TurnEngine, TurnPrep } from "../contract/results.ts";
import { KIND_TO_INTENT } from "../contract/results.ts";
import type { ChatService } from "../contract/service.ts";
import { requireHost, requireParticipant } from "../guard.ts";
import {
  buildCommittedMessageView,
  combineReasoning,
  freezeVariantContentStatement,
  insertCanonMessageStatements,
  insertMessageAssetStatements,
  isRetainedParentFenceViolation,
} from "../persistence/canon-write.ts";
import { loadGlobalPlaneGate } from "../persistence/global-plane-gate.ts";
import { commitHostFencedWrite } from "../persistence/host-fenced-write.ts";
import { claimPendingTurn, insertPendingTurn, loadPendingTurns, loadPendingTurnsForHost, loadPendingTurnsForReclaim } from "../persistence/invites.ts";
import { loadTailIsUserMessage } from "../persistence/message-window.ts";
import { loadParticipants, loadPresentRole } from "../persistence/participants-read.ts";
import {
  loadCanonHistory,
  loadChatRow,
  loadContinueSnapshot,
  loadHasSelectedCanonUserMessage,
  loadIsReplyToLatestUserMessage,
  loadMaxMessageSeq,
  loadMessageView,
  loadPendingUserText,
  loadSlotTarget,
  loadStoredUserMacroValues,
} from "../persistence/queries.ts";
import { commitRetainedCanonStats } from "../persistence/retained-canon.ts";
import { prepareContinueRestoreForRoleData } from "../persistence/role-encoding.ts";
import { abortSettlesOwedReply, registryAbortReason } from "../substrate/abort-cause.ts";
import { isBelowHistoryFloor } from "../substrate/auth/index.ts";
import { loadChatIdentityProducer } from "../substrate/chat-identity.ts";
import { stampGameState, swapGameState } from "../substrate/game-state-injections.ts";
import { refuseClosedAdmission } from "../substrate/handoff-barrier.ts";
import { composeProse, legacyProseOverrides } from "../substrate/index.ts";
import { createViewerTextScrub, projectViewReturnForViewer, stripMessagesForViewer, viewerReadsHidden } from "../substrate/member-visibility.ts";
import { ATTACHMENT_NAME_MAX_CHARS } from "../substrate/messages.ts";
import { ownedCitedAssetIds } from "../substrate/owned-citations.ts";
import { classifyParticipant, isArbiterEligible } from "../substrate/participant-actor.ts";
import { isAiDriven, speakerKey } from "../substrate/participants.ts";
import { hostConsentOf, humanSeatPersonasOf, lorePersonaIdsOf, seatsMultipleHumans } from "../substrate/participants-humans.ts";
import { PRESET_FORMAT_SLOT_IDS } from "../substrate/prose.ts";
import { createRegexNoticeEpisode } from "../substrate/regex-notice-episode.ts";
import { mintClaimExempt, mintRoomAdmission } from "../substrate/room-tokens.ts";
import { projectRpgTranscript } from "../substrate/rpg-transcript.ts";
import { userMessageDelta } from "../substrate/stats-delta.ts";
import { collectTeaching, resolveTeachingKnobs } from "../substrate/teaching.ts";
import { hostStopSequences } from "../substrate/turn-intent.ts";

/** The shared per-round identity + ctx the driver reuses by reference. */
type RoundBase = Parameters<TurnEngineOps["driveRound"]>[0]["base"];

/** The `engine/` entries the turn verbs run, bound at the composition root. */
type TurnEngineOps = typeof chatTurnEngineOps;

/** Collaborators not on `ChatContext` (the second factory arg). */
interface TurnDeps {
  readonly assembly: ChatAssemblyOps;
  readonly turnEngine: TurnEngineOps;
  readonly engine: TurnEngine;
  readonly admission: HandoffBarrier;
  readonly activeTurns: ActiveTurns;
  readonly emit: EmitDurableChatEventOp;
  readonly prng: RandomSource;
  readonly delay: DelayOp;
  /** A turn resolves under its registered Stop signal, so a Stop ends a held resolve. */
  readonly resolveConnection: ChatServiceDeps["resolveConnection"];
  /** The foreign half of the assemble ctx (preset/persona/settings), resolved at the composition root. The
   *  chat-internal half is gathered by `gatherAssembleContext`. */
  readonly resolveForeignInputs: ResolveForeignInputsOp;
  /** The husk→real transition (R0). A user line and a generated turn are the two loudest claims
   *  there are; both fire through the chokepoints `commitUserTurn` / `resolveTurnBase`, plus the two
   *  rounds that pass neither: `forceCharacterTurn` (after its host and seat gates) and `resolveRequestTurn`
   *  (after its origin, presence and forced-speaker refusals). */
  readonly claimChat: ClaimChatOp;
  /** The present-seat gate an owed round (a drain, a release) passes for the room's frozen host, so the round's turns
   *  commit under a claim like every other turn. The line the round answers already claimed the room. */
  readonly getMembership: GetMembership;
  /** The rooms whose owed reply is being started (the file header's one-round-per-tail ruling).
   *  ASSUMES(single-replica): the claim is this process's, as the handoff barrier and the active-turns registry are. */
  readonly replyClaims: Set<ChatId>;
}

/** Take the room's reply claim, or null when a release or a wait-mode send already holds it. Disposal frees it on
 *  every exit of the holder's scope, a throw included. */
function claimReply(claims: Set<ChatId>, chatId: ChatId): Disposable | null {
  if (claims.has(chatId)) {
    return null;
  }
  claims.add(chatId);
  return {
    [Symbol.dispose]: (): void => {
      claims.delete(chatId);
    },
  };
}

/** The turn-running slice of `ChatService` this grouped file owns. */
type TurnVerbs = Pick<
  ChatService,
  | "send"
  | "commitMessage"
  | "forceCharacterTurn"
  | "abort"
  | "swipe"
  | "continueTurn"
  | "impersonateStream"
  | "generate"
  | "replyToTail"
  | "undoContinue"
  | "revertContinue"
  | "drainDeferredTurns"
>;

/** How many trailing canon rows feed the `smart` arbiter's transcript. */
const RECENT_TRANSCRIPT = 10;

/** The `TurnPrep` patch carrying the per-chat tool-recurse cap: present only when the chat set one (absent ⇒
 *  the engine's seed default stands). One home so every generating prep threads it identically. */
const recursePatch = (toolRecurseLimit: number | undefined): { toolRecurseLimit?: number } => (toolRecurseLimit !== undefined ? { toolRecurseLimit } : {});

// What a file name may not carry into an image ref's alt: the brackets and backslash that end or escape it, the braces
// a macro opens with (the body renders macros for display), and line breaks.
const ALT_UNSAFE_RE = /[[\]\\{}\p{Cc}]+/gu;
const WHITESPACE_RUN_RE = /\s+/gu;

// The alt an attachment is named by: its file name made safe for a ref, or the fallback when none came with it.
function attachmentAltOf(name: string | undefined): string {
  const safe = (name ?? "").replace(ALT_UNSAFE_RE, " ").replace(WHITESPACE_RUN_RE, " ").trim().slice(0, ATTACHMENT_NAME_MAX_CHARS).trim();
  return safe.length > 0 ? safe : ATTACHMENT_FALLBACK_ALT;
}

/** Composes the persisted body from the (post-regex) user text + one `![<file name>](asset:<id>)` ref per attached
 *  asset. Empty text + attachments yields an image-only body; no attachments returns the text unchanged. */
function composeBodyWithAttachments(text: string, attachmentAssetIds: readonly AssetId[], names: readonly string[]): string {
  if (attachmentAssetIds.length === 0) {
    return text;
  }
  const refs = attachmentAssetIds.map((id, index) => `![${attachmentAltOf(names[index])}](asset:${id})`).join("\n");
  const trimmed = text.trim();
  return trimmed.length > 0 ? `${text}\n\n${refs}` : refs;
}

/** Synthetic trailing-user nudges: the unsteered continue/impersonate/response baseline, riding
 *  `appendUserTurn`. A `guided` steer composes with these. Resolved from the turn's own resolved preset
 *  (`formatStrings`) so an editable/ST-imported nudge actually steers the turn; an absent field falls back to
 *  `DEFAULT_FORMAT_STRINGS`. `responseNudge` rides a `generate` that fires on an ASSISTANT tail (the wand's
 *  Response icon / empty-send-generate) — a reply after the model's own last line, which needs something to
 *  respond to; a Response on a USER tail appends no nudge (the user message is the prompt).
 *
 *  RENDERED through the SAME macro path the steered guided template uses (`resolveNudgeText`), so a nudge's
 *  `{{user}}`/`{{char}}`/`{{person}}` SUBSTITUTE (persona name / character name / the perspective pick) instead
 *  of shipping LITERAL braces to the model — the gap that made the impersonate nudge send `write as {{user}}`
 *  raw and drift back into the character's voice. `person` is the impersonate perspective pick (impersonate
 *  only; continue/response carry no `{{person}}`, so it's a safe no-op there); `registry` is the per-turn
 *  user-macro registry. */
const nudgeOf = (
  resolveNudgeText: ChatAssemblyOps["resolveNudgeText"],
  assembleContext: AssembleContext,
  key: "continueNudge" | "impersonateNudge" | "responseNudge",
  opts: { readonly random: RandomSource; readonly person?: GuidedImpersonatePerson | undefined; readonly registry?: MacroRegistry | undefined },
): string => {
  // The override STORAGE is still `formatStrings.<key>`; the two rungs (override else shipped
  // default) funnel through the ONE prose resolver so precedence can't drift from the registry.
  const id = PRESET_FORMAT_SLOT_IDS[key];
  return resolveNudgeText(assembleContext, resolveProseText(id, legacyProseOverrides(id, assembleContext.promptConfig.formatStrings?.[key])), opts);
};

/** The roster-derived turn substrate: the host, the AI-driven candidates (character + agent — arbitration),
 *  their display names, the seated-character ids (WI/memory), and the present personas. */
interface Room {
  readonly hostUserId: ConsentingHostId;
  readonly candidates: readonly ArbiterCandidate[];
  readonly speakerCandidates: readonly SpeakerCandidate[];
  /** Each seated character's "who is this" line (macros rendered, uncapped) — what both Smart pickers read. */
  readonly characterLines: ReadonlyMap<CharacterId, string>;
  readonly characterIds: readonly CharacterId[];
  /** The `speakerKey`s of the present MUTED seats (character + agent) — the `unmutedCharacters` producer, keyed on
   *  the same seat `disabled` axis arbitration reads. Empty ⇒ nothing muted. */
  readonly mutedSpeakerKeys: ReadonlySet<string>;
  /** The consented seats' personas and the room's pin — whose persona books join the world-info pool (`lorePersonaIdsOf`). */
  readonly personaIds: readonly PersonaId[];
  /** Every PRESENT human's `userId` — the FOREIGN persona read's CONSENT SET (`ResolveForeignInputsOp`):
   *  a persona resolves for this room iff its owner is one of these. Deliberately NOT presence-filtered (an
   *  OFFLINE member is still a member, and the anchor's owner is routinely offline). */
  readonly presentHumanUserIds: readonly UserId[];
  /** Each consented human seat and its persona — the FOREIGN resolver's source for the anchor human's persona. */
  readonly humanSeats: readonly HumanSeatPersona[];
}

/** The §3.6 member RETURN projection for a mutation that hands back ONE `MessageView` (undo/revert continue).
 *  Binds this domain's rpg verdict resolver onto the ONE shared seam (`projectViewReturnForViewer`, shared with
 *  every `edit.ts` return site) — the host reads verbatim, a non-host member gets the body hidden-strip PLUS,
 *  on a deception-active game, the reasoning channel withheld. */
async function projectViewReturn(ctx: ChatContext, view: MessageView, principal: Principal): Promise<MessageView> {
  const viewer = await requireParticipant(ctx, principal, view.chatId);
  if (isBelowHistoryFloor({ type: "messageCommitted", chatId: view.chatId, messageId: view.id, view }, viewer.historyFloorSeq)) {
    throw new ChatNotFoundError(view.chatId);
  }
  return await projectViewReturnForViewer(view, viewer, (chatId) => resolveReasoningHostOnlyFor(ctx, chatId));
}

/** The injected rpg deception verdict for one chat: `false` when rpg isn't wired / the chat is not a
 *  deception-active game (so a plain chat is byte-identical to the pre-P3 behavior). */
async function resolveReasoningHostOnlyFor(ctx: ChatContext, chatId: ChatId): Promise<boolean> {
  return (await ctx.rpg?.resolveReasoningHostOnly(chatId)) ?? false;
}

/** The §3.6 deception-active verdict for a mutation OUTCOME return toward a non-host member. `false` for a host
 *  (they read verbatim — the resolve is skipped) / a non-game / non-deception chat. Threaded into
 *  `stripMessagesForViewer` so a member who ran a deception-game turn never receives the reasoning bytes. */
async function reasoningHostOnlyFor(ctx: ChatContext, chatId: ChatId, membership: { readonly role: ParticipantRoleState }): Promise<boolean> {
  if (viewerReadsHidden(membership)) {
    return false;
  }
  return await resolveReasoningHostOnlyFor(ctx, chatId);
}

/** Loads the present roster → the {@link Room}. Hostless is unusable (leak-free NOT_FOUND), and so is a room
 *  whose turn host is outside its consent set: a disabled host is treated exactly like a departed one, so no turn
 *  runs on that account's connection. A deferred turn supplies its already-frozen host so cards, assembly, tools,
 *  and funding retain one identity across replay; that host must still consent at drain time. */
async function loadRoom(
  ctx: ChatContext,
  deps: Pick<TurnDeps, "turnEngine">,
  chatId: ChatId,
  seat: { readonly anchorPersonaId: PersonaId | null; readonly frozenHostUserId?: UserId },
): Promise<Room> {
  const { anchorPersonaId, frozenHostUserId } = seat;
  const participants = await loadParticipants(ctx.db, chatId);
  const consent = await hostConsentOf(ctx, participants, frozenHostUserId);
  if (consent.kind === "hostless") {
    throw new ChatNotFoundError(chatId);
  }
  if (consent.kind === "withheld") {
    throw new ChatHostWithoutConsentError(chatId);
  }
  // The persona-CONSENT set (not presence-filtered — see `Room.presentHumanUserIds`), narrowed by the
  // disabled-account containment gate (owner-ruled) the host check above read.
  const { hostUserId, consentSet: presentHumanUserIds } = consent;
  const aiRows = participants.filter((r) => isAiDriven(r.kind));
  const charRows = aiRows.flatMap((r) => {
    const actor = classifyParticipant(r);
    return actor?.kind === "character" ? [{ ...r, characterId: actor.characterId }] : [];
  });
  const [cards, distillates] = await Promise.all([
    Promise.all(charRows.map((r) => ctx.getCard({ ownerId: hostUserId, characterId: r.characterId }))),
    ctx.resolveCharacterDistillates(
      hostUserId,
      charRows.map((r) => r.characterId),
    ),
  ]);

  const humanSeats = humanSeatPersonasOf(participants, presentHumanUserIds);

  const charCandidates: ArbiterCandidate[] = charRows.map((r) => ({
    ref: { characterId: r.characterId },
    talkativeness: r.talkativeness,
    disabled: r.disabled,
    leftSeq: r.leftSeq,
  }));

  const charSpeakerCandidates: SpeakerCandidate[] = charRows.map((r, i) => ({
    ref: { characterId: r.characterId },
    name: cards[i]?.name ?? "",
  }));
  const candidates: ArbiterCandidate[] = [...charCandidates];
  const rosterMeter = createCelMeter();
  const characterLines = new Map(
    charRows.map((r, i) => [r.characterId, deps.turnEngine.characterLine(cards[i] ?? null, distillates.get(r.characterId), ctx.now(), rosterMeter)] as const),
  );
  return {
    hostUserId,
    candidates,
    speakerCandidates: [...charSpeakerCandidates],
    characterLines,
    characterIds: charRows.map((r) => r.characterId),
    mutedSpeakerKeys: new Set(candidates.filter((c) => c.disabled).map((c) => speakerKey(c.ref))),
    personaIds: lorePersonaIdsOf(humanSeats, anchorPersonaId),
    presentHumanUserIds,
    humanSeats,
  };
}

/** The present, NON-MUTED character names a NARRATOR turn actually voices — the narrator nudge's `{{names}}`
 *  and its single-character guard. Muted seats are excluded on the same `disabled` axis arbitration reads: a muted
 *  member's card still informs the merged turn, but the nudge must not name them as a voice. */
function narratorMemberNamesOf(room: Room): readonly string[] {
  return room.speakerCandidates
    .filter((c) => !room.mutedSpeakerKeys.has(speakerKey(c.ref)))
    .map((c) => c.name)
    .filter((n) => n.length > 0);
}

/** The joined candidate names (narrator `{{char}}`-as-whole-room); collapses to the single name at one candidate. */
function joinedCandidateName(speakerCandidates: readonly SpeakerCandidate[]): string {
  return speakerCandidates
    .map((c) => c.name)
    .filter((n) => n.length > 0)
    .join(", ");
}

/** The last-assistant speaker (ban-last seed) + the trailing canon rows the `smart` arbiter reads. */
async function canonFacts(ctx: ChatContext, chatId: ChatId): Promise<{ lastSpeaker: SpeakerRef | null; recentRows: readonly MessageView[] }> {
  // turn assembly for `send` — the prompt is the ROOM's. A turn is one shared utterance broadcast to every member, so per-reader assembly is incoherent; the reply's BYTES reach each member through the clamped bus/read paths.
  const canon = await loadCanonHistory(ctx.db, chatId);
  return {
    lastSpeaker: lastSpeakerRef(canon.findLast((m) => m.role === "assistant")),
    recentRows: canon.slice(-RECENT_TRANSCRIPT),
  };
}

/** The `smart` arbiter's transcript: each row under its speaker's name. A per-speaker reply is persisted with its
 *  own name label stripped (`cleanPerSpeakerReply`), so the content alone cannot say who spoke. Names resolve
 *  from each row's own stamp through the room's message-stamp identity producer, so a character who has left
 *  keeps its name. A user row with no resolvable persona reads under the default persona name, the same name
 *  `{{user}}` falls back to; an unnamed assistant or system row stays bare. */
async function transcriptLines(ctx: ChatContext, rows: readonly MessageView[]): Promise<readonly TranscriptLine[]> {
  if (rows.length === 0) {
    return [];
  }
  const names = buildIdentityNameContext(await loadChatIdentityProducer(ctx.ownerReads, { messages: rows }));
  return projectRpgTranscript(rows, names).map((line, i) => ({
    speakerName: line.speakerName ?? (line.role === "user" ? DEFAULT_PERSONA_NAME : null),
    text: line.content,
    characterId: rows[i]?.characterId ?? null,
  }));
}

/** The ban-last speaker ref for the last assistant row: its characterId; null when there is no prior assistant
 *  turn or the row carries no character. */
function lastSpeakerRef(row: { readonly characterId: CharacterId | null } | undefined): SpeakerRef | null {
  if (row === undefined) {
    return null;
  }
  if (row.characterId !== null) {
    return { characterId: row.characterId };
  }
  return null;
}

/** The built turn context + the resolved host memory config threaded onto every `TurnPrep` — one source of
 *  truth, the same value recall reads. */
interface BuiltTurnContext {
  readonly assembleContext: AssembleContext;
  /** `assembleContext` as an auto-mode beat reads it: the game's roll note, which answers the player's own stamp,
   *  is left out because a chained beat answers another character. `undefined` when the two are the same. */
  readonly chainAssembleContext?: AssembleContext | undefined;
  readonly memoryConfig: MemoryConfig | null | undefined;
  /** The round-level recall inputs staged for the engine's per-speaker witnessed re-run (D6); `null` when
   *  there is no character to key on (memory off / an empty roster) ⇒ the engine keeps round-level `memory`. */
  readonly memoryRecall: MemoryRecallInputs | null;
  /** The round's record of host regex scripts its passes did not apply (see `TurnPrep.regexNotices`). */
  readonly regexNotices: RegexNoticeEpisode;
  /** The host's resolved turn-behavior arm — the custom stops the prep threads onto the request
   *  + the auto-continue/auto-swipe knobs the send post-round hook gates on. Defaulted to all-off. */
  readonly chatBehavior: ChatBehaviorInputs;
  /** The tool names a game turn's GATHER contributed (D58) — threaded onto the round base →
   *  `TurnPrep.attachedToolNames` (the pipeline resolves them against the tool-use registry). Empty for a
   *  non-game turn (byte-identical); empty until the rpg tool registry lands even for a game. */
  readonly attachedToolNames: readonly string[];
  /** The TERMINAL wire tools a game turn's GATHER contributed (R1 — the folded state extraction), threaded
   *  onto the PERSISTING lifecycle's prep only. `undefined` for a non-game / non-folded turn (byte-identical). */
  readonly terminalTools: readonly ChatTool[] | undefined;
  /** D58 slot-adjacency (threaded onto `TurnPrep` → the engine marks the turn dice-eligible after
   *  minting `turnId`). False for a non-game / ineligible turn (byte-identical). */
  readonly respondsToLatestUserTurn: boolean;
  /** The per-turn user-macro registry (WAVE MU) — closures, threaded onto every `TurnPrep.macroRegistry`
   *  (never the serializable `assembleContext`). `null` ⇒ the preset authored no user macros (byte-identical). */
  readonly macroRegistry: MacroRegistry | null;
  /** The per-turn user-macro FREEZE registry (WAVE MU) — the SEND greeting-freeze bakes a greeting-embedded
   *  user macro against it. `null` ⇒ no user macros (byte-identical to the process `VOLATILE_ONLY_REGISTRY`). */
  readonly freezeMacroRegistry: MacroRegistry | null;
  /** The turn's effective user-macro draw record (frozen ∪ fresh) — persisted onto every committed variant.
   *  `null` ⇒ the turn drew nothing. */
  readonly userMacroDraws: UserMacroDraws | null;
  /** The M2 card wire knob a game turn's GATHER contributed (parity-plus §3.5) — threaded onto `TurnPrep` →
   *  `runTurnPipeline.cardKeepLastX`. ABSENT ≠ ZERO: `undefined` for a NON-GAME turn (no window — every stored
   *  card rides the wire whole), `0` for a game whose host kept the rpg default (every card stubs). This used
   *  to floor to `0`, which gave a chat with no game the strictest setting of a feature it never opted into. */
  readonly cardKeepLastX: number | undefined;
}

/** The `TurnPrep` fields EVERY generating kind carries IDENTICALLY — one home for the block that was spelled
 *  out at seven call sites (send / force / swipe / continue / generate / the deferred-drain base / the
 *  auto-chain base). Fold rather than record: the sites do not merely look alike, they CHANGE
 *  TOGETHER — `terminalTools`, `cardKeepLastX` and the recurse patch each arrived at all seven at once, and
 *  the next such field is why this exists.
 *
 *  WHAT DELIBERATELY STAYS AT THE CALL SITE: `kind`, `persist`, `speakerCharacterId`, `lockFree`, `signal`,
 *  the automation origin stamps, `acceptedTurnId`, and the two fields only SOME kinds own —
 *  `respondsToLatestUserTurn` (a swipe/send/drain fact, absent on continue/generate) and the macro-registry
 *  spread (absent on the two drain bases). Folding those in would let a site silently acquire a field it
 *  deliberately lacks, which is the failure mode a shared builder invites; the split is exactly the line
 *  between "every kind, same value" and "this kind's own answer".
 *
 *  Derived `Pick`, never a re-spelled shape — a `TurnPrep` field rename lands here as a tsc error. */
type SharedTurnPrepFields = Pick<
  TurnPrep,
  | "assembleContext"
  | "attachmentQuality"
  | "connection"
  | "triggeredBy"
  | "funderUserId"
  | "runAsUserId"
  | "extraStopSequences"
  | "memoryConfig"
  | "memoryRecall"
  | "regexNotices"
  | "attachedToolNames"
  | "terminalTools"
  | "cardKeepLastX"
  | "toolRecurseLimit"
>;

/** Build {@link SharedTurnPrepFields} from the turn's already-resolved bundle. `built` is structural: both
 *  `commitUserTurn`'s `built` and `resolveTurnBase`'s flattened result satisfy {@link BuiltTurnContext}. */
function sharedTurnPrepFields(env: {
  readonly built: BuiltTurnContext;
  /** The turn's resolved identity pair — taken WHOLE (never as two fields) so the call stays one line: the
   *  multi-line argument literal an unpacked signature forces is itself a duplicated block, which is this
   *  same clone one level up. `deps.turnEngine.resolveTurnIdentity`'s result and the deferred drain's consented triple both satisfy it. */
  readonly identity: { readonly triggeredBy: UserId; readonly funderUserId: ConsentingHostId; readonly runAsUserId: ConsentingHostId };
  readonly connection: Resolved<"chat">;
  readonly toolRecurseLimit: number | undefined;
}): SharedTurnPrepFields {
  const { built, identity, connection } = env;
  return {
    assembleContext: built.assembleContext,
    connection,
    triggeredBy: identity.triggeredBy,
    funderUserId: identity.funderUserId,
    runAsUserId: identity.runAsUserId,
    extraStopSequences: hostStopSequences(built.chatBehavior),
    attachmentQuality: built.chatBehavior.attachmentQuality,
    memoryConfig: built.memoryConfig,
    ...(built.memoryRecall !== null ? { memoryRecall: built.memoryRecall } : {}),
    regexNotices: built.regexNotices,
    attachedToolNames: built.attachedToolNames,
    terminalTools: built.terminalTools,
    cardKeepLastX: built.cardKeepLastX,
    ...recursePatch(env.toolRecurseLimit),
  };
}

/** The turn's driving {@link TurnKind} → the `injection_trigger` {@link GenerationType} gate. Exhaustive
 *  Record — a new TurnKind fails tsc here rather than silently defaulting. */
const GENERATION_TYPE_FOR_KIND: Record<TurnKind, GenerationType> = {
  send: "normal",
  generate: "normal",
  force: "normal",
  auto: "normal",
  swipe: "swipe",
  continue: "continue",
  impersonate: "impersonate",
};

/** Whose persona each turn kind's `{{user}}` binds ({@link TurnVoice}): every canon turn speaks for the room's
 *  anchor human, so who pressed send never changes the cached prompt (D122 as amended); an impersonate draft is
 *  the pressing human's own next line. */
const VOICE_FOR_KIND: Record<TurnKind, TurnVoice> = {
  send: "anchor",
  generate: "anchor",
  force: "anchor",
  auto: "anchor",
  swipe: "anchor",
  continue: "anchor",
  impersonate: "trigger",
};

/** Whether a turn of each kind writes a reply. The composer fill writes into the composer and never into canon. */
const WRITES_REPLY_FOR_KIND: Record<TurnKind, boolean> = {
  send: true,
  generate: true,
  force: true,
  auto: true,
  swipe: true,
  continue: true,
  impersonate: false,
};

/** The per-turn user-macro registry build (WAVE MU delivery) + the D53 loud-degrade for a refused def.
 *  A top-level helper so its branch (rejected-log) stays OUT of `buildTurnContext`'s cognitive-complexity
 *  budget. `null` ⇒ the preset authored no user macros (the byte-identical singleton fast path).
 *
 *  User-macro input VALUES (D169) live in a per-chat SIBLING typed column
 *  (`chats.user_macro_values`, read via `loadStoredUserMacroValues`) — NOT the flat `chats.variableValues`
 *  (which can't hold the nested-typed `UserMacroValues`). Absent picks ⇒ `{}` ⇒ the defaults posture
 *  (unpicked inputs → per-kind defaults; random-pick pool → ALL options).
 *
 *  TWO DEF HOMES (D345): the resolved preset's macros AND the game's (`ChatRpgOps.resolveUserMacros` — the injected
 *  op, never a sideways rpg import). The game shadows the preset on a name clash; the builder owns that
 *  policy (see `assembly/user-macros.ts`). */
/** The turn's user-macro INPUT sides, both reads in one place (kept out of `buildTurnContext`'s
 *  cognitive-complexity budget): the GAME's declared defs (the second definition home — the injected rpg op,
 *  `[]` for a non-game/unwired chat) and the per-chat picks bag. The picks read is SKIPPED entirely when
 *  neither home declares a macro — no wasted row read on the overwhelming majority of turns. */
async function loadTurnUserMacroInputs(
  ctx: ChatContext,
  turn: { readonly chatId: ChatId; readonly authorUserId: UserId; readonly automationDepth: number },
  presetDefs: readonly UserMacroSpec[],
): Promise<{ readonly gameDefs: readonly UserMacroSpec[]; readonly pluginGroups: readonly UserMacroDefGroup<"plugin">[]; readonly values: UserMacroValues }> {
  // The THIRD definition home (U6): the turn AUTHOR's own plugin macros, already resolved to values by the
  // plugin plane under its assembly deadline. Unwired ⇒ `[]` (byte-identical), and the two reads are
  // independent so they run together rather than in series on the turn's critical path.
  const { chatId } = turn;
  const [gameDefs, pluginMacros] = await Promise.all([
    ctx.rpg === null ? Promise.resolve<readonly UserMacroSpec[]>([]) : ctx.rpg.resolveUserMacros(chatId),
    ctx.pluginMacros === null ? Promise.resolve([]) : ctx.pluginMacros(turn.authorUserId, chatId, turn.automationDepth),
  ]);
  const pluginGroups = pluginMacros.map(
    ({ pluginId, defs, aliases }): UserMacroDefGroup<"plugin"> => ({ source: { kind: "plugin", id: pluginId }, defs, aliases }),
  );
  // The picks read is for the INPUT-declaring homes only: a plugin macro declares no inputs (it is a resolved
  // value), so it never makes a turn pay for the picks row.
  if (presetDefs.length === 0 && gameDefs.length === 0) {
    return { gameDefs, pluginGroups, values: {} };
  }
  return { gameDefs, pluginGroups, values: await loadStoredUserMacroValues(ctx.db, chatId) };
}

function buildTurnUserMacrosForTurn(args: {
  readonly buildTurnUserMacros: ChatAssemblyOps["buildTurnUserMacros"];
  readonly logger: Logger;
  readonly chatId: ChatId;
  readonly foreign: ForeignInputs;
  readonly prng: RandomSource;
  readonly values: UserMacroValues;
  readonly gameDefs: readonly UserMacroSpec[];
  readonly pluginGroups: readonly UserMacroDefGroup<"plugin">[];
  readonly frozenUserMacroDraws: UserMacroDraws | undefined;
}): TurnUserMacros | null {
  const userMacros = args.buildTurnUserMacros({
    preset: { source: { kind: "preset", id: args.foreign.presetId ?? null }, defs: args.foreign.promptConfig.userMacros },
    // The game group's source id is the game's CHAT id.
    ...(args.gameDefs.length > 0 ? { game: { source: { kind: "game", id: args.chatId }, defs: args.gameDefs } } : {}),
    ...(args.pluginGroups.length > 0 ? { plugin: args.pluginGroups } : {}),
    values: args.values,
    ...(args.frozenUserMacroDraws !== undefined ? { frozenDraws: args.frozenUserMacroDraws } : {}),
    prng: args.prng,
  });
  if (userMacros !== null && userMacros.rejected.length > 0) {
    getLog(args.logger).warn({ chatId: args.chatId, rejected: userMacros.rejected }, "chat: user macro(s) rejected at turn build");
  }
  return userMacros;
}

/** The gather-args registry spread (WAVE MU) — the render + freeze registries when user macros were built,
 *  else `{}` (the pure build's singleton fallback). A top-level helper so its branch stays OUT of
 *  `buildTurnContext`'s cognitive-complexity budget. */
function gatherMacroRegistries(userMacros: TurnUserMacros | null): {
  macroRegistry?: MacroRegistry;
  freezeMacroRegistry?: MacroRegistry;
  macroTrace?: MacroSlice;
} {
  return userMacros !== null ? { macroRegistry: userMacros.registry, freezeMacroRegistry: userMacros.freezeRegistry, macroTrace: userMacros.trace } : {};
}

/** The `BuiltTurnContext`/`TurnBase` user-macro fields (WAVE MU): the render + freeze registries + the draw
 *  record, all null when no user macros were built. A top-level helper so the null-coalescing stays out of
 *  `buildTurnContext`'s / `resolveTurnBase`'s cognitive-complexity budget. */
function userMacroFields(userMacros: TurnUserMacros | null): {
  macroRegistry: MacroRegistry | null;
  freezeMacroRegistry: MacroRegistry | null;
  userMacroDraws: UserMacroDraws | null;
} {
  return userMacros !== null
    ? { macroRegistry: userMacros.registry, freezeMacroRegistry: userMacros.freezeRegistry, userMacroDraws: userMacros.draws }
    : { macroRegistry: null, freezeMacroRegistry: null, userMacroDraws: null };
}

/** The `TurnPrep`/`RoundBase` user-macro spread (WAVE MU) — the render registry + the draw record OMITTED
 *  when null (exactOptionalPropertyTypes), so a non-user-macro turn's prep is byte-identical. A top-level
 *  helper so its two branches stay out of the verbs' cognitive-complexity budgets. */
function prepMacroFields(
  macroRegistry: MacroRegistry | null,
  userMacroDraws: UserMacroDraws | null,
): { macroRegistry?: MacroRegistry; userMacroDraws?: UserMacroDraws } {
  return {
    ...(macroRegistry !== null ? { macroRegistry } : {}),
    ...(userMacroDraws !== null ? { userMacroDraws } : {}),
  };
}

/** The rpg gather-args spread — the macro feed + the game turn's `{{expr::…}}` CEL activation (parity-plus
 *  §12), each omitted when absent so a non-game turn's args stay byte-identical. A top-level helper so these
 *  branches stay OUT of `buildTurnContext`'s cognitive-complexity budget.
 *
 *  The gather's INJECTIONS are deliberately NOT here: they ride the S2 teaching collection (chat's own
 *  the rpg-gather contributor projects them, `teaching-contribution.ts`), so every prose steering contributor reaches
 *  assembly through ONE channel. */
function rpgAssembleFields(rpg: ChatRpgGatherResult | null): {
  rpgMacros?: Readonly<Record<string, string>>;
  rpgCelBindings?: Readonly<Record<string, unknown>>;
} {
  if (rpg === null) {
    return {};
  }
  return {
    rpgMacros: rpg.macros,
    ...(rpg.celBindings !== undefined ? { rpgCelBindings: rpg.celBindings } : {}),
  };
}

/** The {@link TurnTrigger} for a turn a LIVE human drives — their id plus their SEAT's persona, which is
 *  `null` when the seat holds none (an invite-joined member, a user who owns no persona at all). That null
 *  is the honest kit floor ("User"); it must never coalesce into the chat anchor, which would present a
 *  member to the model wearing the HOST's identity (INVITE-JOIN-NULL-PERSONA). */
function humanTrigger(userId: UserId, personaId: PersonaId | null): TurnTrigger {
  return { kind: "human", userId, personaId };
}

/** Builds the one immutable assemble ctx for the round: resolves the foreign half from chat-supplied keys,
 *  then gathers the chat-internal half + builds the pure ctx. Returns the built ctx plus the resolved memory
 *  config so the caller threads the same resolution recall uses. */
async function buildTurnContext(
  ctx: ChatContext,
  deps: TurnDeps,
  args: {
    readonly chatId: ChatId;
    readonly runAsUserId: ConsentingHostId;
    /** The turn's FUNDER (whose connection it runs on) — the rpg gather's delivery verdict reads it. */
    readonly funderUserId: ConsentingHostId;
    readonly model: ModelId;
    readonly kind: TurnKind;
    readonly characterIds: readonly CharacterId[];
    /** The soul-resolved seated agents (D60) — appended to the assembled seated characters so an agent speaker rides the
     *  one turn path. Empty ⇒ byte-identical to a character-only room. */

    /** The muted-seat `speakerKey`s (character + agent) — threaded to `unmutedCharacters` for `{{groupNotMuted}}`. */
    readonly mutedSpeakerKeys: ReadonlySet<string>;
    readonly personaIds: readonly PersonaId[];
    /** The FOREIGN persona read's consent set — see {@link Room.presentHumanUserIds}. */
    readonly presentHumanUserIds: readonly UserId[];
    readonly humanSeats: readonly HumanSeatPersona[];
    readonly anchorPersonaId: PersonaId | null;
    /** WHO drives this turn ({@link TurnTrigger}). It binds prompt-config `{{user}}` only on a `trigger`-voice
     *  kind ({@link VOICE_FOR_KIND}). REQUIRED (the union's two arms are total): a turn with no live triggering
     *  human states `{kind:"none"}`. */
    readonly trigger: TurnTrigger;
    /** The turn's cascade depth: 0 for a human's turn, the requesting rule's or plugin's child depth for `requestTurn`.
     *  A plugin macro's guest runs at it, so a write the macro makes stamps one deeper. REQUIRED, so a new caller states it. */
    readonly automationDepth: number;
    /** D58 slot-adjacency: is this turn (re)generating the assistant slot that DIRECTLY responds
     *  to the latest user message (send / deferred-drain / swipe-of-that-slot)? Drives the rpg dice feed-forward
     *  flag + eligibility so a later GM/auto round never re-feeds a stale die. Absent ⇒ false (ineligible). */
    readonly respondsToLatestUserTurn?: boolean | undefined;
    /** The text of the user message a deferred drain answers, for the rpg gather only: the message is canon, so it
     *  never rides the assembly's pending text. Absent ⇒ the gather reads the room's latest user message. */
    readonly answeredUserText?: string | undefined;
    readonly guided?: GuidedSteer | undefined;
    /** The Ruling-B `{{char}}` for a HOST-authored / null-speaker context (Chat-Macro-Resolution.md ruling B):
     *  the JOINED CANDIDATE names (multi-character room, == `{{group}}`) / the single character (solo). Chat is the
     *  authority on this identity resolution — threaded into the rpg gather so the host `steeringNote`'s
     *  `{{char}}` follows the SAME value every other human-authored `{{char}}` uses (never a re-derived
     *  protagonist). Empty for a room with no characters. */
    readonly candidateCharForHostRow: string;
    /** THIS chat's parsed `metadata` blob — the room half of the B1 offer-choices knob (the host half rides
     *  `foreign.chatBehavior`). Threaded from the CALLER rather than re-read here because every caller already
     *  holds the row (`requireHost`/`requireParticipant` loaded it, or the drain path read it), so the turn
     *  path buys no extra query; REQUIRED so tsc names any future caller that forgets it. */
    readonly chatMetadata: ChatMetadata;
    /** The zone the turn's time macros read (the file header's clock ruling). A REQUIRED key, so every turn
     *  states its clock; `undefined` reads UTC. */
    readonly timeZone: IanaTimeZone | undefined;
    /** The turn's registered Stop signal, which ends the gather's retrieval. */
    readonly signal: AbortSignal;
  } & (
    | {
        readonly pendingUserText?: string | undefined;
        readonly regenSlotMessageId?: never;
        readonly frozenUserMacroDraws?: never;
      }
    | {
        readonly pendingUserText?: never;
        /** The assistant slot this turn REGENERATES (a swipe/reroll's `append-variant` target — the slot the canon
         *  context also stops BEFORE). Threaded to the rpg gather so a reroll's tracked state reads as of before
         *  the slot instead of the still-selected abandoned variant's snapshot (VER-1b). Absent for a fresh turn
         *  and for `continue` (whose context INCLUDES the slot, so the head is its honest state). */
        readonly regenSlotMessageId?: MessageId | undefined;
        /** The slot's persisted user-macro draw record (WAVE MU) on a swipe/continue turn — replayed byte-exact
         *  so the re-generation resolves the identical draw. Absent (send/generate/impersonate) ⇒ a fresh draw. */
        readonly frozenUserMacroDraws?: UserMacroDraws | undefined;
      }
  ),
  /** SEND sink — when present and host-tier scripts resolve, writes the post-regex user text for the verb to persist. */
  out?: SendRegexSink,
): Promise<BuiltTurnContext> {
  // The GM-voice preset REDIRECT early hop (D58) — resolved BEFORE the foreign preset read so
  // a game turn assembles the game's gmPresetId instead of the host default. Null op / non-game ⇒ null ⇒ absent
  // ⇒ the host default (byte-identical). It rides the FOREIGN-inputs args (the established turn-knob seam).
  const presetOverride = ctx.rpg !== null ? await ctx.rpg.resolvePresetOverride(args.chatId) : null;
  const foreign = await deps.resolveForeignInputs({
    chatId: args.chatId,
    runAsUserId: args.runAsUserId,
    anchorPersonaId: args.anchorPersonaId,
    presentHumanUserIds: args.presentHumanUserIds,
    humanSeats: args.humanSeats,
    trigger: args.trigger,
    voice: VOICE_FOR_KIND[args.kind],
    ...(presetOverride !== null ? { presetOverride } : {}),
  });
  // A game turn's GATHER (D58): the 8 rpg macros + the depth-0 reminder injection + the tool
  // names to attach. Null op / non-game ⇒ null ⇒ a byte-identical non-game turn (no macros, no injection, no tools).
  // The host `steeringNote`'s identity-macro binding, both computed CHAT-SIDE (chat owns identity resolution):
  //   `{{user}}` = `foreign.personas.active?.name` — the turn's voice persona (NOT the pinned anchor; a
  //      steeringNote is a current-action steer, exactly like the guided/nudge path).
  //   `{{char}}` = `args.candidateCharForHostRow` — the Ruling-B host/null-speaker `{{char}}` (the JOINED CANDIDATE NAMES in a
  //      multi-character room, the single character in solo), so the steeringNote's `{{char}}` matches every
  //      other human-authored `{{char}}` (rpg splices chat's value, never re-derives a protagonist).
  // Threaded so rpg renders the steeringNote's macros (guided-safe) instead of shipping literal braces.
  // The turn preset's composed prose overrides + the Ruling-B identity pair, hoisted because BOTH the rpg
  // gather and the S2 teaching collection resolve prose slots from them — and they must resolve the SAME
  // bytes or the choices-teach containment check below cannot see a game's teach (`teaching-contribution.ts`).
  const turnProse = composeProse({ preset: foreign.promptConfig.prose });
  const teachIdentity = { user: foreign.personas.active?.name, char: args.candidateCharForHostRow };
  const gatherArgs: GatherTurnContextArgs<AbortSignal> = {
    signal: args.signal,
    chatId: args.chatId,
    funderUserId: args.funderUserId,
    pendingUserText: args.pendingUserText ?? args.answeredUserText,
    respondsToLatestUserTurn: args.respondsToLatestUserTurn ?? false,
    steerIdentity: teachIdentity,
    // The swipe/reroll target (VER-1b): rpg resolves the turn's tracked state as of BEFORE this slot, the
    // same cut this turn's canon context takes, so a reroll is never told the abandoned variant's beats.
    regenSlotMessageId: args.regenSlotMessageId,
    // PROSE-1 — the reminder's teach/heading overrides, PRESET-homed. Composed
    // by home for the same no-cascade reason `buildAssembleContext` does it: a key only survives from the
    // storage its slot actually homes in, so a stale key in the blob is inert rather than authoritative.
    // `foreign.promptConfig` is the REDIRECTED preset on a game turn (`presetOverride`, resolved above), so
    // the teaches a table authored on its GM preset are the ones the reminder gets.
    prose: turnProse,
  };
  const rpg = ctx.rpg !== null ? await ctx.rpg.gatherTurnContext(gatherArgs) : null;
  // THE S2 TEACHING COLLECTION — the ONE assembly of "what this chat's model is told it can do", collected
  // right after the gather so the rpg-gather contributor (chat's own rpg projection) sees THIS turn's gather. Its
  // `injections` ride the one prose-steering channel to assembly; its `toolNames` are the turn's wire attach
  // set. An empty registry ⇒ both empty ⇒ byte-identical to a turn built before this seam existed.
  const teaching = await collectTeaching(ctx.teaching, {
    chatId: args.chatId,
    runAsUserId: args.runAsUserId,
    // B1 — the room's own posture over the frozen host's per-user default; ONE precedence home.
    knobs: resolveTeachingKnobs(args.chatMetadata, foreign.chatBehavior ?? DEFAULT_CHAT_BEHAVIOR),
    writesReply: WRITES_REPLY_FOR_KIND[args.kind],
    prose: turnProse,
    identity: teachIdentity,
    rpgGather: rpg,
  });
  // The per-turn user-macro registries (WAVE MU delivery) — resolved ONCE via the top-level helper (kept out
  // of this function's cognitive-complexity budget). `null` when no user macros are authored ⇒ every render
  // seam falls back to the process singletons (byte-identical); the registries ride `TurnPrep` (closures),
  // NEVER the serializable `assembleContext`. The INPUT picks come from the per-chat sibling store
  // (`chats.user_macro_values`); read ONLY when macros are authored (no wasted read on a non-user-macro turn).
  const userMacroInputs = await loadTurnUserMacroInputs(
    ctx,
    { chatId: args.chatId, authorUserId: args.runAsUserId, automationDepth: args.automationDepth },
    foreign.promptConfig.userMacros,
  );
  const userMacros = buildTurnUserMacrosForTurn({
    buildTurnUserMacros: deps.assembly.buildTurnUserMacros,
    logger: ctx.logger,
    chatId: args.chatId,
    foreign,
    prng: deps.prng,
    values: userMacroInputs.values,
    gameDefs: userMacroInputs.gameDefs,
    pluginGroups: userMacroInputs.pluginGroups,
    frozenUserMacroDraws: args.frozenUserMacroDraws,
  });
  // The gather sink: the caller's SEND sink when present (so `sendUserText` still surfaces), else a private
  // one — either way `gatherMemory` stages `memoryRecall` here for the engine's per-speaker witnessed re-run.
  const sink: SendRegexSink = out ?? {};
  const regexNotices = createRegexNoticeEpisode();
  const globalVariables = await stageTurnGlobalVariables(ctx, args);
  const assembleContext = await ctx.gatherAssembleContext(
    {
      chatId: args.chatId,
      retrieval: "strict",
      signal: args.signal,
      runAsUserId: args.runAsUserId,
      model: args.model,
      characterIds: args.characterIds,
      mutedSpeakerKeys: args.mutedSpeakerKeys,
      personaIds: args.personaIds,
      // The pending row's author for the recall query. `none` ⇒ null (the union has no third arm).
      triggerUserId: args.trigger.kind === "human" ? args.trigger.userId : null,
      multiHuman: seatsMultipleHumans(args.presentHumanUserIds),
      globalVariables,
      generationType: GENERATION_TYPE_FOR_KIND[args.kind],
      prng: deps.prng,
      choicePicks: "random",
      timeZone: args.timeZone,
      regexNotices,
      ...(args.pendingUserText !== undefined ? { pendingUserText: args.pendingUserText } : {}),
      ...(args.guided !== undefined ? { guided: args.guided } : {}),
      // The rpg gather-args: macro feed + the game turn's `{{expr::…}}` CEL activation (parity-plus §12), each
      // omitted when absent so a non-game turn / a lite gather that stages none stays byte-identical (⇒
      // `{{expr::rpg.…}}` errors-to-""). Extracted to keep this fn under the cognitive-complexity budget.
      ...rpgAssembleFields(rpg),
      // The S2 collection's injections — ALREADY origin-stamped by their producers (chat's rpg projection
      // stamps `game-state`), merged with the chat's own `chat_injections` rows at the ONE merge site.
      teachingInjections: teaching.injections,
      // The per-turn user-macro RENDER + FREEZE registries (WAVE MU) — absent ⇒ the pure build's singleton fallback.
      ...gatherMacroRegistries(userMacros),
    },
    foreign,
    sink,
  );
  const reminder = await settleRpgReminder(ctx, { gatherArgs, rpg, sendUserText: sink.sendUserText, assembled: assembleContext });
  return {
    assembleContext: reminder.assembled,
    chainAssembleContext: reminder.chain,
    memoryConfig: foreign.memoryConfig,
    memoryRecall: sink.memoryRecall ?? null,
    regexNotices,
    chatBehavior: foreign.chatBehavior ?? DEFAULT_CHAT_BEHAVIOR,
    // R2 — the wire attach set is the UNION over the teaching contributions' `toolNames` (teach and attach
    // travel together), and this is the one seam a contributor attaches through.
    attachedToolNames: teaching.toolNames,
    terminalTools: rpg?.terminalTools,
    respondsToLatestUserTurn: args.respondsToLatestUserTurn ?? false,
    // NO `?? 0` — absence is the signal (see `BuiltTurnContext.cardKeepLastX`): only a game's gather contributes
    // this, so a non-game turn must pass `undefined` (no window) rather than inherit the rpg default.
    cardKeepLastX: rpg?.cardKeepLastX,
    ...userMacroFields(userMacros),
  };
}

// The host's global plane (D46) loads only in a room no other human has ever held a seat in, here or in a room it was
// copied from, and only when the room's pin is absent or the host's own: room text has no reliable author.
async function stageTurnGlobalVariables(ctx: ChatContext, args: { readonly chatId: ChatId; readonly runAsUserId: UserId }): Promise<TurnGlobalVariables> {
  const gate = await loadGlobalPlaneGate(ctx.db, args.chatId);
  const pin = gate?.anchorPersonaId ?? null;
  // A pin whose persona is gone has no owner, as the old left join read it.
  const pinOwnerId = pin === null ? null : ((await ctx.ownerReads.personas([pin])).get(pin)?.ownerId ?? null);
  if (gate !== undefined && !gate.everShared && (pinOwnerId === null || pinOwnerId === args.runAsUserId)) {
    return { mode: "staged", values: await ctx.loadGlobalVariables(args.runAsUserId), writes: [], heldReads: [] };
  }
  return { mode: "held", values: {}, writes: [], heldReads: [] };
}

/** Settles the game's reminder against the line the player's message became, and splits out the form an auto-mode beat
 *  reads. The gather runs before assembly, so it saw the draft; the USER_INPUT regex and the volatile freeze rewrite it
 *  inside assembly, and the stored line is their output, so a rewritten send asks the gather again about that text.
 *  Only a reminder that actually differs is swapped in: a stampless turn keeps its bytes. */
async function settleRpgReminder(
  ctx: ChatContext,
  args: {
    readonly gatherArgs: GatherTurnContextArgs<AbortSignal>;
    readonly rpg: ChatRpgGatherResult | null;
    readonly sendUserText: string | undefined;
    readonly assembled: AssembleContext;
  },
): Promise<{ readonly assembled: AssembleContext; readonly chain: AssembleContext | undefined }> {
  const { gatherArgs, rpg, sendUserText } = args;
  if (ctx.rpg === null || rpg === null) {
    return { assembled: args.assembled, chain: undefined };
  }
  const rewritten = gatherArgs.pendingUserText !== undefined && sendUserText !== undefined && sendUserText !== gatherArgs.pendingUserText;
  const settled = rewritten ? ((await ctx.rpg.gatherTurnContext({ ...gatherArgs, pendingUserText: sendUserText })) ?? rpg) : rpg;
  const assembled = settled === rpg ? args.assembled : swapGameState(args.assembled, stampGameState(rpg.injections), stampGameState(settled.injections));
  const chain =
    settled.chainInjections === undefined ? undefined : swapGameState(assembled, stampGameState(settled.injections), stampGameState(settled.chainInjections));
  return { assembled, chain };
}

/** Persists a user message (a fresh slot + its one variant) and emits `messageCommitted`. Persists exactly
 *  the content it's handed — the caller resolves the post-regex text.
 *
 *  Seq TOCTOU: the user-row seq is allocated outside the engine's per-chat lock (acquired later, for the AI
 *  turn). Two concurrent same-chat sends can read the same head and collide on the `messages (chatId, seq)`
 *  unique. This retries once on that violation: the loser re-derives the now-higher head and re-mints ids.
 *  The failed batch rolls back atomically before any emit, so the retry never double-commits. */
async function persistUserMessage(
  ctx: ChatContext,
  emit: TurnDeps["emit"],
  args: {
    readonly claim: RoomClaim;
    readonly content: string;
    readonly authorUserId: UserId;
    readonly personaId: PersonaId | null;
    readonly hostUserId: UserId;
    /** Ownership-verified attachment ids (the caller ran the trust boundary). Empty ⇒ a plain message. */
    readonly attachmentAssetIds: readonly AssetId[];
    /** The composer draft as AUTHORED — before the volatile freeze, the `user_input` prompt transform, the
     *  USER_INPUT regex and the attachment-ref compose (D129-F). Passed unconditionally; the writer stores it
     *  only when one of those legs actually changed a byte. */
    readonly rawContent: string;
    /** What the SEND freeze baked out of that draft, in occurrence order. Empty ⇒ nothing froze ⇒ NULL. */
    readonly macroFreezes: MacroFreezeRecord;
  },
): Promise<MessageView> {
  const { chatId } = args.claim;
  const now = ctx.now();
  const attempt = async (): Promise<MessageView> => {
    const params = {
      messageId: ctx.newMessageId(),
      variantId: ctx.newMessageVariantId(),
      chatId,
      seq: (await loadMaxMessageSeq(ctx.db, chatId)) + 1,
      role: "user" as const,
      authorUserId: args.authorUserId,
      personaId: args.personaId,
      now,
      variant: { content: args.content, rawContent: args.rawContent, macroFreezes: args.macroFreezes },
    };
    const statements = insertCanonMessageStatements(ctx.db, params);
    // Attachment rows ride the same atomic batch, keyed on this attempt's messageId so a retry re-links correctly.
    statements.push(
      ...insertMessageAssetStatements(ctx.db, {
        rows: args.attachmentAssetIds.map((assetId) => ({
          id: ctx.newMessageAssetId(),
          messageId: params.messageId,
          assetId,
        })),
        origin: "attached",
        now,
      }),
    );
    // characterId null — the stats rebuild's per-char grain is assistant-only.
    await commitRetainedCanonStats(ctx, args.claim, statements, {
      deltas: [userMessageDelta({ ownerId: args.hostUserId, characterId: null, content: args.content, now })],
      sources: [],
      contributions: [],
    });
    return buildCommittedMessageView(params);
  };
  const view = await attempt().catch((err: unknown) => {
    if (isConstraintViolation(err)?.kind === "unique") {
      return attempt();
    }
    throw err;
  });
  await emit({ type: "messageCommitted", chatId, messageId: view.id, view });
  await ctx.emitChatChanged(chatId);
  return view;
}

/** What {@link arbitrate} resolved: the name-mapped speakers, plus whether the turn was CANCELLED mid-
 *  arbitration (the side-LLM call saw the turn's signal fire). File-local — the callers pass it straight to
 *  their own outcome, nothing outside this verb reads it. `aborted:true` ⇒ `speakers: []`. */
interface ArbitrationOutcome {
  readonly speakers: readonly SpeakerCandidate[];
  readonly aborted: boolean;
  /** True when the result came from the FORCED hard-override (a `@mention`/explicit target that resolved to
   *  an eligible seat), not from a policy. The caller uses it to coerce a narrator room to a per-speaker
   *  round for the named character — the third forced-speaker door. */
  readonly forcedOverride: boolean;
}

/** Arbitrates who speaks. An `@mention`/forced target hard-overrides any policy; `smart` (no forced) runs
 *  the side-LLM, and a side-LLM that threw / answered off-roster degrades to the deterministic `natural`
 *  arbitration — VISIBLY (the `smart_arbitration_degraded` warning; D41 bans a silent degrade). Maps
 *  resolved ids back to their character names.
 *
 *  `aborted` is the OTHER outcome and never a degrade: the turn's signal fired during the side-LLM call, so
 *  the round is cancelled — no warning (nothing degraded), no speakers, and the caller must stop rather than
 *  fall back and generate anyway. Only the `smart` arm can report it; the deterministic arm is synchronous. */
async function arbitrate(
  ctx: ChatContext,
  deps: TurnDeps,
  args: {
    readonly chatId: ChatId;
    /** The round's trigger — whose `summarize` connection the smart arbiter spends (§8.5b). */
    readonly funderUserId: ConsentingHostId;
    readonly group: GroupConfig;
    readonly candidates: readonly ArbiterCandidate[];
    readonly speakerCandidates: readonly SpeakerCandidate[];
    /** Each character's "who is this" line — what both `smart` pickers describe a candidate with. */
    readonly characterLines: ReadonlyMap<CharacterId, string>;
    /** The round's assembled context — the `smart` arbiter reads the human players and the scene off it. */
    readonly assembled: AssembleContext;
    readonly forcedIds?: readonly CharacterId[] | undefined;
    /** Characters the human's message names as a plain word — `natural`'s soft activation (send only). */
    readonly mentionedIds?: readonly CharacterId[] | undefined;
    readonly lastSpeaker: SpeakerRef | null;
    /** Whether the last speaker is banned from this round's pool — {@link banLastFor} at the caller (the
     *  trigger and the room's `allowSelfResponses`). Default TRUE. It rides BESIDE `lastSpeaker` rather than
     *  nulling it because the two are different questions: the ban is ELIGIBILITY, `lastSpeaker` is also the
     *  `pooled` ROTATION ORIGIN. */
    readonly banLast?: boolean | undefined;
    /** The trailing canon rows the `smart` arbiter reads; named into a transcript only on that arm. */
    readonly recentRows: readonly MessageView[];
    readonly maxSpeakers?: number | undefined;
    /** The turn's abort signal — threaded into the `smart` side-LLM call so a non-responsive arbiter box
     *  can't hang the turn. */
    readonly signal: AbortSignal;
  },
): Promise<ArbitrationOutcome> {
  const forced = args.forcedIds ?? [];
  let refs: readonly SpeakerRef[];
  // A narrator room never reaches the Smart picker: its contract cannot hold `smart` (a narrator round voices
  // everyone in one generation and consumes no arbitrated speaker). An `@mention` of only muted or departed seats
  // forces nobody, so the picker runs as if none was typed.
  const forcesSomeone = args.candidates.some((c) => forced.includes(c.ref.characterId) && isArbiterEligible({ leftSeq: c.leftSeq, disabled: c.disabled }));
  if (args.group.policy === "smart" && !forcesSomeone) {
    const smart = await smartPick(ctx, deps, args);
    if (smart.aborted) {
      return { speakers: [], aborted: true, forcedOverride: false };
    }
    if (smart.degraded) {
      await deps.emit({ type: "warning", chatId: args.chatId, code: SMART_DEGRADE_CODES[args.group.smartPicker] });
    }
    // A Smart pick may name several responders; the single-reply paths (the auto-chain, generate) take the first.
    refs = args.maxSpeakers === undefined ? smart.speakers : smart.speakers.slice(0, args.maxSpeakers);
  } else {
    refs = deps.turnEngine.selectSpeakers({
      candidates: args.candidates,
      policy: args.group.policy,
      lastSpeaker: args.lastSpeaker,
      ...(args.banLast !== undefined ? { banLast: args.banLast } : {}),
      forcedIds: forced,
      mentionedIds: args.mentionedIds,
      rng: deps.prng,
      maxSpeakers: args.maxSpeakers,
    });
  }
  const byKey = new Map(args.speakerCandidates.map((c) => [speakerKey(c.ref), c] as const));
  const speakers = refs.flatMap((ref) => {
    const c = byKey.get(speakerKey(ref));
    return c !== undefined ? [c] : [];
  });
  // Did the FORCED branch fire? `selectSpeakers` takes it only when a forced id intersects the eligible set,
  // and returns exactly that intersection — so a returned speaker who is a forced target proves it. The
  // converse is safe too: when no forced id is eligible the result is policy-derived off the eligible pool,
  // which is disjoint from the (ineligible) forced ids.
  const forcedKeys = new Set(forced.map((characterId) => speakerKey({ characterId })));
  const forcedOverride = speakers.some((c) => forcedKeys.has(speakerKey(c.ref)));
  return { speakers, aborted: false, forcedOverride };
}

/** The warning each Smart picker's degrade raises: both fall back to `natural`, but the fix differs. */
const SMART_DEGRADE_CODES: Record<SmartPicker, PlainChatWarningCode> = {
  reranker: "speaker_rerank_unavailable",
  utility: "smart_arbitration_degraded",
};

type SmartPickArgs = Pick<
  Parameters<typeof arbitrate>[2],
  | "chatId"
  | "funderUserId"
  | "group"
  | "candidates"
  | "speakerCandidates"
  | "characterLines"
  | "assembled"
  | "mentionedIds"
  | "lastSpeaker"
  | "banLast"
  | "recentRows"
  | "signal"
>;

/** Smart's pick, by the room's picker: the bound reranker (the default) or the Utility-model arbiter. Both read
 *  the same roster: the candidates, their names and their "who is this" lines. */
async function smartPick(ctx: ChatContext, deps: TurnDeps, args: SmartPickArgs): Promise<SmartArbitrationResult> {
  const transcript = await transcriptLines(ctx, args.recentRows);
  const shared = {
    candidates: args.candidates,
    speakerCandidates: args.speakerCandidates,
    characterLines: args.characterLines,
    humanNames: deps.turnEngine.humanPlayerNames([args.assembled.activePersona?.name, ...(args.assembled.people ?? []).map((p) => p.name)], transcript),
    lastSpeaker: args.lastSpeaker,
    ...(args.banLast !== undefined ? { banLast: args.banLast } : {}),
    mentionedIds: args.mentionedIds,
    rng: deps.prng,
    signal: args.signal,
  };
  if (args.group.smartPicker === "reranker") {
    return await deps.turnEngine.rerankPick({
      ...shared,
      reranker: () => ctx.resolveSpeakerReranker(args.funderUserId, args.signal),
      lastLine: transcript.at(-1) ?? null,
    });
  }
  // The funder's Utility-role preset over the `arbiter` posture: the arbiter runs on the funder's Utility
  // connection. The result is the structured call's options as-is.
  const arbiterSampling = resolveSideGenSampling(SIDE_GEN_POSTURES.arbiter, await ctx.resolveUtilityPresetParams(args.funderUserId));
  return await deps.turnEngine.smartArbitrate({
    ...shared,
    arbiter: (send) => ctx.resolveSpeakerArbiter(args.funderUserId, args.chatId, send, args.signal),
    transcript,
    room: args.assembled,
    sampling: arbiterSampling,
    // PROSE-1 census 75 — the arbiter prompt is the room HOST's slot, resolved beside its sampling.
    prose: await ctx.resolveChatProse(args.chatId),
  });
}

/** Whether a round bans the last speaker. A `natural` round answering a live human message bans no one, so
 *  the human can name the character who just spoke and get them. Every other round (the auto-chain, a drained
 *  or requested turn, generate's Auto, any other policy) bans unless the room allows self-responses. */
function banLastFor(group: GroupConfig, humanTriggered: boolean): boolean {
  if (humanTriggered && group.policy === "natural") {
    return false;
  }
  return !group.allowSelfResponses;
}

/** Coerces a room config to `per-speaker` for a single forced character, so a narrator room still forces a
 *  per-speaker turn for the named character. */
function asPerSpeaker(group: GroupConfig): GroupConfig {
  if (group.output === "per-speaker") {
    return group;
  }
  return {
    output: "per-speaker",
    policy: group.policy,
    smartPicker: group.smartPicker,
    cardScope: "merged",
    speakerTags: group.speakerTags,
    groupNudge: group.groupNudge,
    autoMode: group.autoMode,
    autoModeMaxTurns: group.autoModeMaxTurns,
    autoModeDelayMs: group.autoModeDelayMs,
    allowSelfResponses: group.allowSelfResponses,
    memberCardVisibility: group.memberCardVisibility,
    waitForEveryone: group.waitForEveryone,
  };
}

/** Runs the auto-mode AI→AI chain after a human-triggered round: re-arbitrates one speaker per iteration
 *  (ban-last unless `allowSelfResponses`), drives a single-speaker round, repeats to the bound/interrupt/
 *  no-eligible/lock. Every chained turn is `triggeredBy` the chain-starter. */
async function runChain(
  ctx: ChatContext,
  deps: TurnDeps,
  args: {
    readonly base: RoundBase;
    /** The assemble ctx the chained beats read: the round's own, minus whatever answers only the human's message. */
    readonly chainContext: AssembleContext | undefined;
    readonly group: GroupConfig;
    readonly room: Room;
    readonly groupCharacterId: CharacterId | null;
    readonly narratorSpeakerName: string;
    readonly signal: AbortSignal;
    readonly initialLastSpeaker: SpeakerRef | null;
  },
): Promise<AutoModeResult> {
  // Each beat is its own accepted turn: `nextSpeaker` mints the id and `runTurn` drives under it.
  let chainTurnId = args.base.acceptedTurnId;
  return await deps.turnEngine.runAutoMode({
    maxTurns: args.group.autoModeMaxTurns,
    delayMs: args.group.autoModeDelayMs,
    delay: deps.delay,
    signal: args.signal,
    initialLastSpeaker: args.initialLastSpeaker,
    nextSpeaker: async (last) => {
      // Each chain iteration re-arbitrates the NEXT speaker via the same `smart` side-LLM that can HANG — the
      // very window the primary `turnAccepted` fix opened the slot for. The loop only calls `nextSpeaker` when a
      // turn is genuinely about to be arbitrated (it guards `aborted()` before each step), so this is never a
      // speculative open. Re-open the slot NOW (completed→pending flicker between speakers is honest — the
      // arbiter IS working); `speakerCharacterId` is null until this arbitration resolves it, exactly like the
      // primary emit. Every exit below resolves this slot (turnStarted→terminal on the speaking path via
      // runTurn, turnAborted on a cancelled arbitration, turnCompleted on a no-next-speaker end, and
      // turnAborted from the engine on a pre-start refusal — the base carries `acceptedTurnId`).
      const chainIntent = KIND_TO_INTENT.auto;
      const turnId = ctx.newChatTurnId();
      chainTurnId = turnId;
      await deps.emit({ type: "turnAccepted", chatId: args.base.claim.chatId, turnId, intent: chainIntent, speakerCharacterId: null, targetMessageId: null });
      // RECORDED TWIN, not a fold: `runAiRound`'s own arbitrate call below shares this room plumbing
      // and then DIVERGES on the fields that decide the answer — that one passes the caller's `forcedIds` and
      // an origin `lastSpeaker`, this chain pass deliberately passes neither (a chained beat has no forced
      // pick, and it re-reads `facts` because the previous beat just committed). Two sites, and the shared
      // half is the room's candidate lists — a builder for them would hide exactly the arguments that differ.
      const closes = { chatId: args.base.claim.chatId, turnId, kind: "auto", automationDepth: args.base.automationDepth } as const;
      const arbitration = await closeSlotOnThrow(deps, closes, async () => {
        const facts = await canonFacts(ctx, args.base.claim.chatId);
        return await arbitrate(ctx, deps, {
          chatId: args.base.claim.chatId,
          funderUserId: args.base.funderUserId,
          group: args.group,
          candidates: args.room.candidates,
          speakerCandidates: args.room.speakerCandidates,
          characterLines: args.room.characterLines,
          assembled: args.base.assembleContext,
          // `allowSelfResponses` lifts the BAN, nothing else: `last` still rides as the arbitration's rotation
          // origin, or `pooled` (the "Round-robin" room) re-picks the first roster seat every beat and the
          // chain becomes one character monologuing under a control that promises a rotation.
          lastSpeaker: last,
          banLast: banLastFor(args.group, false),
          recentRows: facts.recentRows,
          maxSpeakers: 1,
          signal: args.signal,
        });
      });
      // A cancelled arbitration yields no speaker, which stops the chain. CLOSE the slot this
      // iteration opened with `turnAborted` (the user's Stop mid-chain-arbitration), mirroring the primary window.
      if (arbitration.aborted) {
        await deps.emit({
          type: "turnAborted",
          chatId: args.base.claim.chatId,
          turnId,
          intent: chainIntent,
          reason: registryAbortReason(args.signal),
          automationDepth: args.base.automationDepth ?? 0,
        });
        return null;
      }
      const next = arbitration.speakers[0] ?? null;
      // No-next-speaker end (everyone muted/left): the engine never runs this iteration, so nothing else closes
      // the slot this iteration opened — close it with the honest no-reply terminal (the primary no-eligible pattern).
      if (next === null) {
        await deps.emit({ type: "turnCompleted", chatId: args.base.claim.chatId, turnId, intent: chainIntent, messageId: null });
      }
      return next;
    },
    runTurn: async (speaker) =>
      await deps.turnEngine.driveRound({
        engine: deps.engine,
        base: { ...args.base, assembleContext: args.chainContext ?? args.base.assembleContext, kind: "auto", acceptedTurnId: chainTurnId },
        group: args.group,
        speakers: [speaker],
        groupCharacterId: args.groupCharacterId,
        narratorSpeakerName: args.narratorSpeakerName,
        narratorMemberNames: narratorMemberNamesOf(args.room),
      }),
  });
}

/** The shared AI-response body of a human `send` AND a drained deferred turn: arbitrate the responder(s) off
 *  the committed canon, mint the narrator group-character when needed, drive the round, then (if autoMode)
 *  chain AI→AI. Returns the round OUTCOME — the committed rows PLUS whether it aborted mid-round (so `send`
 *  propagates the truth instead of hardcoding `aborted:false`). A mid-round abort STOPS before the auto-mode
 *  chain: the caller cancelled, so we do not start an AI→AI chain on top of the cancelled round. Both callers
 *  owe the same "who speaks next" response — the only difference is the caller persists a user line first
 *  (send) or not (drain). */
async function runAiRound(
  ctx: ChatContext,
  deps: TurnDeps,
  args: {
    readonly base: RoundBase;
    /** The ctx the auto-mode chain's beats read — see {@link runChain}. Absent ⇒ they read `base`'s. */
    readonly chainContext?: AssembleContext | undefined;
    readonly group: GroupConfig;
    readonly room: Room;
    readonly signal: AbortSignal;
    /** Human `@mention` hard-override (send only). A drained turn re-arbitrates naturally — the pending row
     *  carries no message text to parse. */
    readonly forcedIds?: readonly CharacterId[] | undefined;
    /** Characters the human's message names as a plain word (send only) — `natural`'s soft activation. */
    readonly mentionedIds?: readonly CharacterId[] | undefined;
    /** Whether the last speaker sits this round out — {@link banLastFor} at the call site, which alone knows
     *  whether a live human message triggered the round. */
    readonly banLast: boolean;
    /** Whether to run the auto-mode AI→AI chain after the human-triggered round. Absent/true for a human send
     *  or drain (the host's autoMode setting governs). A non-human `requestTurn` passes `false` — an autonomous
     *  trigger is ONE injected beat, never a chain (bounded spend; the room's autoMode is a human affordance). */
    readonly chain?: boolean | undefined;
  },
): Promise<TurnOutcome> {
  // ACCEPT the turn to the room BEFORE arbitration: `turnStarted` fires only once the engine runs — AFTER the
  // `smart` side-LLM arbitration below, which can HANG on a non-responsive arbiter box. Without this emit the
  // client's turn slot stayed idle through that hang, so the user had no Stop affordance while the turn was in
  // fact live and abortable (the abort signal already threads into arbitration). `turnAccepted` opens the slot
  // now; every exit below is TOTAL — it resolves that slot (turnStarted→terminal on the speaking path,
  // turnAborted on a cancelled arbitration or a throw before the engine, turnCompleted on a no-eligible round,
  // turnAborted from the engine on a pre-start refusal — see the `acceptedTurnId` base below). `speakerCharacterId` is null
  // (arbitration has not picked yet); the later `turnStarted` re-opens the slot with the resolved speaker.
  const intent = KIND_TO_INTENT[args.base.kind];
  const turnId = ctx.newChatTurnId();
  await deps.emit({ type: "turnAccepted", chatId: args.base.claim.chatId, turnId, intent, speakerCharacterId: null, targetMessageId: null });
  // …and every engine turn this round drives (here, and each auto-chain iteration below) carries that
  // acceptance, so the engine's PRE-START refusals close the slot instead of stranding it. This closed a real
  // send-path hole, not just a swipe one: a `locked` refusal is SWALLOWED by `driveRound` (it yields the round)
  // and a consent/budget refusal throws straight past every emit — either way the accept above used to be the
  // last event the room ever saw for this turn.
  const base: RoundBase = { ...args.base, acceptedTurnId: turnId };

  const closes = { chatId: args.base.claim.chatId, turnId, kind: args.base.kind, automationDepth: args.base.automationDepth } as const;
  const arbitration = await closeSlotOnThrow(deps, closes, async () => {
    const facts = await canonFacts(ctx, args.base.claim.chatId);
    return await arbitrate(ctx, deps, {
      chatId: args.base.claim.chatId,
      funderUserId: args.base.funderUserId,
      group: args.group,
      candidates: args.room.candidates,
      speakerCandidates: args.room.speakerCandidates,
      characterLines: args.room.characterLines,
      assembled: args.base.assembleContext,
      forcedIds: args.forcedIds,
      mentionedIds: args.mentionedIds,
      lastSpeaker: facts.lastSpeaker,
      banLast: args.banLast,
      recentRows: facts.recentRows,
      signal: args.signal,
    });
  });
  // CANCELLED mid-arbitration: the caller stopped the turn while the `smart` side-LLM was deciding. End here
  // — no narrator mint, no round, no generation on a turn nobody is waiting for. Nothing committed, so the
  // outcome is the bare aborted shape (the only pre-engine abort source is `activeTurns`: the caller's own Stop
  // or the host's room-gone sweep read "user", the registry's shutdown dispose reads "shutdown" — the heartbeat's "stale" lock abort lives INSIDE the
  // engine and cannot fire before a turn starts). The `turnAborted` bus emit — deliberately WITHHELD before
  // `turnAccepted` existed (the slot was idle, nothing listened) — now CLOSES the slot this abort left open.
  // Depth rides `automationDepth` off the base (0 for a human turn) so an automation cascade gates the same as
  // the engine's own `turnAborted`.
  if (arbitration.aborted) {
    const reason = registryAbortReason(args.signal);
    await deps.emit({ type: "turnAborted", chatId: args.base.claim.chatId, turnId, intent, reason, automationDepth: args.base.automationDepth ?? 0 });
    return { messages: [], aborted: true, abortReason: reason };
  }
  const speakers = arbitration.speakers;
  // THE THIRD FORCED DOOR (F7): `forceCharacterTurn` and `requestTurn` both coerce a narrator room to a
  // per-speaker turn for the named character; a send-path `@mention` is the same intent typed into the
  // composer and coerces the same way — otherwise it is the one forced door that silently no-ops in a
  // narrator room (the narrator round discards the speaker list). Scoped to the ROUND: the mint and the
  // auto-chain below still read the ROOM's own config, so the chain resumes narrating.
  const roundGroup = arbitration.forcedOverride ? asPerSpeaker(args.group) : args.group;
  const groupCharacterId =
    args.group.output === "narrator"
      ? (
          await closeSlotOnThrow(deps, closes, () =>
            ctx.mintSyntheticGroupCharacter({
              ownerId: args.base.runAsUserId,
              chatId: args.base.claim.chatId,
            }),
          )
        ).characterId
      : null;
  const narratorSpeakerName = joinedCandidateName(args.room.speakerCandidates);
  // Whether the round will drive ANY engine turn: narrator always voices one synthetic turn; per-speaker
  // drives exactly the arbitration result. When arbitration yields NO eligible per-speaker responder the engine
  // never runs, so it emits neither `turnStarted` nor a terminal — and the `turnAccepted` slot above would
  // strand OPEN (a stuck Stop button, the same bug inverted). Close it here with the honest no-reply terminal.
  const drivesAnyTurn = roundGroup.output === "narrator" || speakers.length > 0;
  if (!drivesAnyTurn) {
    await deps.emit({ type: "turnCompleted", chatId: args.base.claim.chatId, turnId, intent, messageId: null });
    return { messages: [], aborted: false, abortReason: undefined };
  }
  const round = await deps.turnEngine.driveRound({
    engine: deps.engine,
    base,
    group: roundGroup,
    speakers,
    groupCharacterId,
    narratorSpeakerName,
    narratorMemberNames: narratorMemberNamesOf(args.room),
  });
  const committed: MessageView[] = [...round.messages];
  if (round.aborted && round.abortReason !== undefined) {
    return { messages: committed, aborted: true, abortReason: round.abortReason };
  }
  if (args.group.autoMode && (args.chain ?? true)) {
    const auto = await runChain(ctx, deps, {
      base,
      chainContext: args.chainContext,
      group: args.group,
      room: args.room,
      groupCharacterId,
      narratorSpeakerName,
      signal: args.signal,
      initialLastSpeaker: lastSpeakerRef(round.messages.findLast((m) => m.role === "assistant")),
    });
    committed.push(...auto.messages);
  }
  return { messages: committed, aborted: false, abortReason: undefined };
}

/** Host-offline defer decision (Part III §5): a NON-host member's send while the funding host is dark queues
 *  the owed AI turn as a durable, NOT-lock-held `pending_turns` row (the frozen identity triple) instead of
 *  running it — the 5-min turn-lock would stale-takeover into a double-run. A host's OWN send never defers
 *  (they are present by definition, making the request). Returns true iff the turn was deferred. */
async function deferIfHostOffline(
  ctx: ChatContext,
  args: {
    readonly principalUserId: UserId;
    readonly triggeredBy: UserId;
    readonly runAsUserId: UserId;
    readonly chatId: ChatId;
    /** The user message the owed reply answers, so the drain reads that send's own text. */
    readonly messageId: MessageId;
    readonly timeZone: SendParams["timeZone"];
  },
): Promise<boolean> {
  if (args.principalUserId === args.runAsUserId || (await ctx.readPresence(args.runAsUserId)).online) {
    return false;
  }
  await insertPendingTurn(ctx.db, {
    id: ctx.newPendingTurnId(),
    chatId: args.chatId,
    triggeredBy: args.triggeredBy,
    runAsUserId: args.runAsUserId,
    timeZone: args.timeZone ?? null,
    messageId: args.messageId,
    createdAt: ctx.now(),
  });
  return true;
}

/**
 * The greeting first-user-turn volatile freeze. When the first user message locks the conversation in, bakes
 * each greeting's nondeterministic macros against the turn's pinned clock + seeded PRNG so they stop shipping
 * the literal `{{roll}}` forever. Identity macros stay raw/per-view so the anchor can still re-resolve.
 *
 * Freezes the selected variant of each pre-first-turn greeting row; idempotent (a frozen row emits no write
 * on a repeat pass), so it's also safe under the concurrent-send retry. A later swipe to an unfrozen
 * alternate is not re-frozen — there is no subsequent "first turn" to catch it.
 *
 * D129-F: the bake now carries its provenance. Each rewritten variant stores the PRE-freeze greeting body in
 * `raw_content` and the occurrences it resolved in `macro_freezes`, so the destroyed bytes and the drawn
 * values both survive — which is what makes a later freeze-at-selection (the documented greeting-swipe gap)
 * and a swipe re-resolution possible at all.
 */
async function freezeGreetingVolatiles(
  ctx: ChatContext,
  deps: TurnDeps,
  args: {
    readonly claim: RoomClaim;
    readonly assembleContext: AssembleContext;
    readonly priorCanon: readonly MessageView[];
    readonly freezeRegistry: MacroRegistry | null;
  },
): Promise<void> {
  const { claim, assembleContext, priorCanon, freezeRegistry } = args;
  const stmts = priorCanon.flatMap((m) => {
    if (m.role !== "assistant") {
      return [];
    }
    // WAVE MU: pass the turn's freeze registry so a greeting embedding a user macro bakes with the turn's
    // bindings/draws; null ⇒ the process `VOLATILE_ONLY_REGISTRY` (byte-identical — user tokens pass through).
    // The sink is per-ROW (never per-registry): the per-turn freeze registry is shared by every greeting here
    // and by the send bake, so one pooled sink would attribute another row's draws to this variant.
    const freezes: MacroFreeze[] = [];
    const frozen = deps.assembly.freezeVolatileMacros(m.content, assembleContext, {
      random: deps.prng,
      freezes,
      ...(freezeRegistry !== null ? { registry: freezeRegistry } : {}),
    });
    // A degraded freeze is empty or partial text: the greeting keeps its unbaked body rather than lose it.
    return frozen.degraded || frozen.text === m.content
      ? []
      : [freezeVariantContentStatement(ctx.db, { variantId: m.selectedVariantId, content: frozen.text, rawContent: m.content, macroFreezes: freezes })];
  });
  if (stmts.length > 0) {
    const chatId = priorCanon[0]?.chatId;
    // A canon list with no chatId cannot name a room to fence against, so it commits UNBUMPED — the one
    // arm `commitHostFencedWrite` cannot express (it takes a chatId by construction).
    if (chatId === undefined) {
      await ctx.db.batch(batchMany(stmts));
    } else {
      await commitHostFencedWrite(ctx, claim, stmts);
    }
  }
}

/** A user body may show at most {@link ASSET_LIST_LIMIT_MAX} pictures, however each one was written: attached,
 *  sent as a block or typed as a ref into the text. It counts every occurrence in the final body, because each
 *  one is a part on the model wire, and it runs before the ownership read so that read stays bounded too. */
function assertPictureCountWithinLimit(chatId: ChatId, body: string): void {
  const pictures = tokenizeContent(body, { committed: true }).filter((span) => span.kind === "image" && span.ref.kind === "asset").length;
  if (pictures > ASSET_LIST_LIMIT_MAX) {
    throw new ChatOperationError(CHAT_OP_CODES.tooManyPictures, `chat ${chatId}: ${pictures} pictures in one message, the limit is ${ASSET_LIST_LIMIT_MAX}`);
  }
}

/** Trust boundary: every claimed attachment id must be owned by the actor. A foreign/gone id is absent from
 *  the owned subset → a leak-free `attachment_not_owned` refusal. No-op for an attachment-free send. */
async function assertAttachmentsOwned(
  filterOwned: ChatContext["filterOwnedAssetIds"],
  principalUserId: UserId,
  chatId: ChatId,
  attachments: readonly AssetId[],
): Promise<void> {
  if (attachments.length === 0) {
    return;
  }
  const owned = new Set(await filterOwned(principalUserId, attachments));
  const foreign = attachments.find((id) => !owned.has(id));
  if (foreign !== undefined) {
    throw new ChatOperationError(CHAT_OP_CODES.attachmentNotOwned, `chat ${chatId}: attachment ${foreign} is not owned by the sender`);
  }
}

// ── Post-round auto-behaviors (server home for the schema-real UserSettings.chat auto-* knobs) ──
// neo honors these CLIENT-side (use-chat-verbs) by re-issuing continue/swipe after the send resolves; orb is
// server-authoritative, so the send verb runs them in-band and joins the follow-up rows onto its outcome.
// emptyEnterReplies has NO arm here — it is a purely CLIENT behavior (the composer calls chat.continueTurn or
// chat.generate on an empty send).

// The auto-continue bound is the host's knob (`UserSettings.chat.autoContinueRounds`, 0 off, ceiling 5), threaded
// via `ChatBehaviorInputs`. The auto-swipe bound is the constant `AUTO_SWIPE_ROUNDS`: a model that keeps producing
// rejects wants a different prompt, not more rerolls, so no reader would change it.

// The swipe and continue bodies under an id the caller minted, so a follow-up's fault log names the turn the bus
// accepted. Private to this module: the service's verbs mint their own id and expose no turn-id parameter.
type AcceptedSwipe = (params: SwipeParams, turnId: ChatTurnId) => Promise<TurnOutcome>;
type AcceptedContinue = (params: ContinueTurnParams, turnId: ChatTurnId) => Promise<TurnOutcome>;

/** The auxiliary verbs the send's post-round auto-behaviors re-enter (built once at {@link createTurn}). Each
 *  re-runs the full member gate under the SAME principal + registers its OWN abort handle, so a user abort
 *  during a follow-up is caught through the normal `abort(chatId, userId)` path. */
interface AutoBehaviorDeps {
  readonly swipe: AcceptedSwipe;
  readonly continueTurn: AcceptedContinue;
}

/** The tail assistant reply of a committed set — the row the auto-behaviors inspect (neo reads `.at(-1)`). */
function tailAssistant(messages: readonly MessageView[]): MessageView | undefined {
  return messages.findLast((m) => m.role === "assistant");
}

/** The auto-swipe rejection predicate (neo parity): the reply is too short (fewer than `minLength` chars) OR
 *  contains a blacklisted phrase (case-insensitive substring; empty phrases ignored). */
function isAutoSwipeRejected(content: string, cfg: ChatBehaviorInputs["autoSwipe"]): boolean {
  const tooShort = content.length < cfg.minLength;
  const blacklisted = cfg.blacklist.some((phrase) => phrase.length > 0 && content.toLowerCase().includes(phrase.toLowerCase()));
  return tooShort || blacklisted;
}

/** Runs ONE auto-behavior follow-up (swipe/continue) and returns its committed tip, or null when it failed —
 *  non-fatal, mirroring neo: the already-committed reply stands and the loop stops. A refusal or a provider failure
 *  stays quiet; a fault (an invariant tripwire, a database error, a defect) is logged at error, and the send still
 *  answers with its committed reply: background housekeeping stays silent to the person. */
async function runAutoFollowUp(
  frame: AutoFrame,
  kind: AutoFollowUpKind,
  target: MessageView,
  run: (turnId: ChatTurnId) => Promise<TurnOutcome>,
): Promise<MessageView | null> {
  const turnId = frame.newTurnId();
  try {
    const outcome = await run(turnId);
    return outcome.messages.at(-1) ?? null;
  } catch (error) {
    const refused = (error instanceof DomainError && !(error instanceof DomainInternalFaultError)) || error instanceof ProviderError;
    if (!refused) {
      getLog(frame.logger).error(
        { err: error, chatId: frame.chatId, messageId: target.id, turnId, followUp: kind },
        "chat: an auto follow-up faulted after the reply committed; the send answers with the committed reply",
      );
    }
    return null;
  }
}

type AutoFollowUpKind = "auto-swipe" | "auto-continue";

/** The resolved auto-behavior frame: the acting principal + chat + the send's viewer zone (each follow-up reads
 *  the clock the send did) + the abort signal that short-circuits a follow-up loop, shared by the swipe/continue
 *  loops. */
interface AutoFrame {
  readonly principal: SendParams["principal"];
  readonly chatId: ChatId;
  readonly timeZone: SendParams["timeZone"];
  readonly signal: AbortSignal;
  readonly logger: ChatContext["logger"];
  readonly newTurnId: ChatContext["newChatTurnId"];
}

/** One send regenerates a rejected reply at most this many times: each regeneration is a full generation. */
const AUTO_SWIPE_ROUNDS = 1;

/** The bounded auto-swipe loop: regenerate the rejected reply, re-checking each fresh variant, up to the
 *  bound. `tip` enters rejected (the caller's precedence gate proved it); stops when a variant passes, the
 *  bound is hit, a swipe fails, or abort fires. */
async function runAutoSwipe(auto: AutoBehaviorDeps, frame: AutoFrame, tip: MessageView, cfg: ChatBehaviorInputs["autoSwipe"]): Promise<MessageView[]> {
  const rows: MessageView[] = [];
  let current = tip;
  for (let i = 0; i < AUTO_SWIPE_ROUNDS && !frame.signal.aborted; i += 1) {
    const target = current;
    const next = await runAutoFollowUp(frame, "auto-swipe", target, (turnId) =>
      auto.swipe({ principal: frame.principal, chatId: frame.chatId, messageId: target.id, timeZone: frame.timeZone }, turnId),
    );
    if (next === null) {
      break;
    }
    rows.push(next);
    current = next;
    if (!isAutoSwipeRejected(next.content, cfg)) {
      break;
    }
  }
  return rows;
}

/** The bounded auto-continue loop: extend a length-capped reply via one continue, up to the bound. Stops
 *  when the tip no longer finished at the length cap, the bound is hit, a continue fails, or abort fires. */
async function runAutoContinue(auto: AutoBehaviorDeps, frame: AutoFrame, tip: MessageView, rounds: number): Promise<MessageView[]> {
  const rows: MessageView[] = [];
  let current = tip;
  for (let i = 0; i < rounds && !frame.signal.aborted; i += 1) {
    if (current.role !== "assistant" || current.finishReason !== "length") {
      break;
    }
    const target = current;
    const next = await runAutoFollowUp(frame, "auto-continue", target, (turnId) =>
      auto.continueTurn({ principal: frame.principal, chatId: frame.chatId, messageId: target.id, timeZone: frame.timeZone }, turnId),
    );
    if (next === null) {
      break;
    }
    rows.push(next);
    current = next;
  }
  return rows;
}

/**
 * The post-round auto-behaviors, run at the verb level AFTER the engine released its per-chat lock
 * (each follow-up re-acquires it fresh): auto-swipe takes PRECEDENCE over auto-continue — they are mutually
 * exclusive (a too-short reply isn't a length-capped one). Returns the committed follow-up rows oldest-first,
 * so the send joins them onto its outcome. Gated on the host's settings — all-off ⇒ [] ⇒ byte-identical.
 */
async function runAutoBehaviors(
  auto: AutoBehaviorDeps,
  args: {
    readonly frame: AutoFrame;
    readonly committed: readonly MessageView[];
    readonly behavior: ChatBehaviorInputs;
  },
): Promise<MessageView[]> {
  const { frame } = args;
  const tip = tailAssistant(args.committed);
  if (tip === undefined || frame.signal.aborted) {
    return [];
  }
  if (args.behavior.autoSwipe.enabled && isAutoSwipeRejected(tip.content, args.behavior.autoSwipe)) {
    return await runAutoSwipe(auto, frame, tip, args.behavior.autoSwipe);
  }
  if (args.behavior.autoContinueRounds > 0) {
    return await runAutoContinue(auto, frame, tip, args.behavior.autoContinueRounds);
  }
  return [];
}

/** Joins the AI round's outcome to the just-committed user row into the send's `TurnOutcome`. A round that
 *  aborted mid-flight (caller cancel / lock-stale) returns the aborted truth with the rows that landed before
 *  it — NO follow-up on a cancelled round (`runAutoBehaviors` short-circuits on the aborted signal
 *  anyway; this makes the intent explicit and carries the abort reason). Otherwise runs the host's post-round
 *  auto-behaviors and joins their rows. */
async function assembleSendResult(
  auto: AutoBehaviorDeps,
  args: {
    readonly frame: AutoFrame;
    readonly userView: MessageView;
    readonly round: TurnOutcome;
    readonly behavior: ChatBehaviorInputs;
  },
): Promise<TurnOutcome> {
  if (args.round.aborted) {
    return {
      messages: [args.userView, ...args.round.messages],
      aborted: true,
      ...(args.round.abortReason !== undefined ? { abortReason: args.round.abortReason } : {}),
    };
  }
  // Post-round auto-behaviors: auto-swipe (too-short/blacklisted reply) takes precedence over
  // auto-continue (length-capped reply) — a reply can't be both. Gated on the host's settings (all-off ⇒ no
  // follow-up, byte-identical), bounded, abort-aware; every follow-up row joins the send's result.
  const followUps = await runAutoBehaviors(auto, { frame: args.frame, committed: args.round.messages, behavior: args.behavior });
  return { messages: [args.userView, ...args.round.messages, ...followUps], aborted: false };
}

/** The rpg send-path commit's own trace root. One name so the debug surface and any future filter agree. */
const RPG_USER_COMMIT_SPAN = "rpg.userCommit";

/** The trace-ring request id the send-path commit is bucketed under — its OWN id, never the HTTP request's:
 *  the dispatch instant still has the `trpc.*` span active, but the commit itself runs after that root has
 *  sealed, so a parented span would be silently dropped as a late orphan. Keyed by the user MESSAGE that
 *  triggered it (there is no turnId on the send path yet). Mirrors `rpgRoundRequestId` in the engine. */
function rpgUserCommitRequestId(messageId: MessageId): string {
  return `rpg-user-commit:${messageId}`;
}

/** Fire-and-forget the rpg SEND-path COMMIT (D58): after the user row lands, lock in the prior
 *  assistant turn's snapshot the user was replying to (+ consume queued dice). Null op = non-rpg chat
 *  (byte-identical no-op); fire-and-forget so a background snapshot-commit never blocks or fails the send.
 *  Wrapped in its own DETACHED root (`withRequestSpan`) for the same reason the engine's rpg round is: it
 *  outlives the request, so without a root of its own its cost and its failures are invisible. */
function fireRpgUserCommit(ctx: ChatContext, claim: RoomClaim, messageId: MessageId): void {
  const { chatId } = claim;
  if (ctx.rpg !== null) {
    const rpg = ctx.rpg;
    const settled = withRequestSpan({ traces: ctx.traces, requestId: rpgUserCommitRequestId(messageId) }, RPG_USER_COMMIT_SPAN, { chatId, messageId }, () =>
      rpg.onUserCommit(claim, messageId),
    ).catch((err: unknown) => getLog(ctx.logger).warn({ err, chatId, messageId }, "rpg: user-commit failed (message already committed)"));
    ctx.trackBackground(settled, chatId);
  }
}

/** The resolved COMMIT half shared by `send` and `commitMessage`: the trust-boundary-cleared, persisted user
 *  row plus every round-input local the send's downstream (defer / round / auto-behavior) reads. Factored so
 *  the persist + first-user-turn greeting freeze + rpg user-commit fire from ONE home (D56's "the commit half
 *  has one home" — `send` and `commitMessage` cannot drift on the trust boundary or the freeze). */
interface CommittedUserTurn {
  readonly membership: Awaited<ReturnType<typeof requireParticipant>>;
  readonly room: Room;
  readonly identity: ReturnType<TurnEngineOps["resolveTurnIdentity"]>;
  readonly connection: Resolved<"chat">;
  readonly group: GroupConfig;
  readonly userView: MessageView;
  readonly built: BuiltTurnContext;
  /** The claim the user line took, which the round's turns commit under. */
  readonly claim: RoomClaim;
}

/** Steps 1-6 of a user-message commit (the front half of `send`; the WHOLE of `commitMessage`): the
 *  membership gate, the attachment trust boundary, the room/identity/connection resolve,
 *  the one assemble ctx (`kind:"send"` — a commit runs a send's GATHER even when no round follows, so a
 *  `commitMessage` first-user-turn freeze is byte-identical to `send`'s), the persist, the first-user-turn
 *  greeting-volatile freeze, and the rpg user-commit. Returns the bundle the round path reads next. */
async function commitUserTurn(
  ctx: ChatContext,
  deps: TurnDeps,
  args: Readonly<Pick<SendParams, "principal" | "chatId" | "content" | "attachmentAssetIds" | "attachmentNames">> & {
    readonly timeZone: SendParams["timeZone"];
    /** The send's Stop signal for its resolve and gather; a commit with no turn passes the background signal. */
    readonly signal: AbortSignal;
  },
): Promise<CommittedUserTurn> {
  const { principal, chatId, content } = args;
  const membership = await requireParticipant(ctx, principal, chatId);
  const attachments = args.attachmentAssetIds ?? [];
  await assertAttachmentsOwned(ctx.filterOwnedAssetIds, principal.userId, chatId, attachments);
  // RECORDED TWIN: `resolveTurnBase` opens with the same three resolves, and the difference is where the
  // claim sits — that path claims right after the room load (D166: a generated turn claims the room), before
  // the identity and connection resolves; this one claims only after the attachment refusal, just before the
  // user row. Folding the trio would put the claim decision behind a helper whose name cannot carry it, which is
  // the ordering bug this file has paid for before.
  const room = await loadRoom(ctx, deps, chatId, { anchorPersonaId: membership.chat.anchorPersonaId });
  const identity = deps.turnEngine.resolveTurnIdentity({
    principalUserId: principal.userId,
    hostUserId: room.hostUserId,
  });
  const connection = await deps.resolveConnection({ funderUserId: identity.funderUserId, signal: args.signal });
  const group = membership.chat.metadata.group ?? DEFAULT_GROUP_CONFIG;

  // Built with the pending user text in the WI haystack before the user row commits; the engine reloads
  // canon (including the committed row) for the wire history.
  const sendOut: SendRegexSink = {};
  const built = await buildTurnContext(
    ctx,
    deps,
    {
      chatId,
      runAsUserId: identity.runAsUserId,
      funderUserId: identity.funderUserId,
      model: connection.model,
      kind: "send",
      characterIds: room.characterIds,

      mutedSpeakerKeys: room.mutedSpeakerKeys,
      personaIds: room.personaIds,
      presentHumanUserIds: room.presentHumanUserIds,
      humanSeats: room.humanSeats,
      anchorPersonaId: membership.chat.anchorPersonaId,
      trigger: humanTrigger(principal.userId, membership.activePersonaId),
      automationDepth: 0,
      pendingUserText: content,
      // A send's AI response directly responds to the just-committed user message (D58): the
      // player's queued d20 feeds its first skill check. Always true for a send.
      respondsToLatestUserTurn: true,
      // The Ruling-B host `{{char}}` (joined candidate names / solo single) for the rpg steeringNote render (chat owns it).
      candidateCharForHostRow: joinedCandidateName(room.speakerCandidates),
      chatMetadata: membership.chat.metadata,
      timeZone: args.timeZone,
      signal: args.signal,
    },
    sendOut,
  );

  // A greeting's volatile macros freeze at the first user turn; detect it before this send commits (no
  // role:"user" row exists yet), then bake the greetings after the row lands.
  // Keep this existence check in the same selected-canon domain as loadCanonHistory, but do not materialize
  // the transcript for established rooms; only the first-user branch needs greeting rows to freeze.
  const isFirstUserTurn = !(await loadHasSelectedCanonUserMessage(ctx.db, chatId));
  // the first-user-turn greeting-freeze probe, reached by BOTH `send` and the D56 post-without-generate `commitMessage`, which shares `send`'s COMMIT half (`commitUserTurn`). Its product is a BOOLEAN (`isFirstUserTurn`) + a server-side greeting-volatile freeze — NO canon bytes flow to the caller (it returns only the just-committed user row, §3.6-projected); the prompt is the ROOM's.
  const priorCanon = isFirstUserTurn ? await loadCanonHistory(ctx.db, chatId) : [];

  const body = composeBodyWithAttachments(sendOut.sendUserText ?? content, attachments, args.attachmentNames ?? []);
  assertPictureCountWithinLimit(chatId, body);
  // A picture typed into the text rather than attached is placed only when the sender owns it, like an edit.
  const typed = await ownedCitedAssetIds(ctx, principal.userId, body, attachments);
  // The first user message claims the room (D166). After every refusal above, because the claim is one-way and
  // a refused send must leave the room unclaimed; before the row, because retained accounting refuses a husk's
  // canon write and the claim replays the creation stats over the canon present at claim.
  const claim = await deps.claimChat(membership.admission);
  const userView = await persistUserMessage(ctx, deps.emit, {
    claim,
    content: body,
    // D129-F provenance: `content` above is the draft after the freeze, the `user_input` transform, the
    // USER_INPUT regex and the attachment compose; `rawContent` is what the human actually typed. The writer
    // collapses it to NULL whenever none of those legs changed a byte.
    rawContent: content,
    macroFreezes: sendOut.sendMacroFreezes ?? [],
    authorUserId: principal.userId,
    // The acting participant's active persona is the author.
    personaId: membership.activePersonaId,
    hostUserId: room.hostUserId,
    attachmentAssetIds: [...attachments, ...typed],
  });

  if (isFirstUserTurn) {
    await freezeGreetingVolatiles(ctx, deps, { claim, assembleContext: built.assembleContext, priorCanon, freezeRegistry: built.freezeMacroRegistry });
  }

  fireRpgUserCommit(ctx, claim, userView.id);

  return { membership, room, identity, connection, group, userView, built, claim };
}

/** Whether a wait-for-everyone room holds the reply to `userView`: a present human has not written since the last
 *  reply, or a later line already landed, whose send owns the round (see the file header). */
async function holdsForOthers(ctx: ChatContext, chatId: ChatId, presentHumanUserIds: readonly UserId[], userView: MessageView): Promise<boolean> {
  const canon = await loadCanonHistory(ctx.db, chatId);
  return canon.at(-1)?.id !== userView.id || humansYetToWrite(presentHumanUserIds, canon).length > 0;
}

/** `send` — persist the user message, build the one immutable assemble ctx, arbitrate the responders, drive
 *  the round, then (if autoMode) chain AI→AI, then run the host's post-round auto-behaviors.
 *  Member-gated; AI turns run as the host. A wait-for-everyone room may hold the round (see the file header). */
function createSend(ctx: ChatContext, deps: TurnDeps, auto: AutoBehaviorDeps): ChatService["send"] {
  return async ({ principal, chatId, content, attachmentAssetIds, attachmentNames, timeZone }: SendParams): Promise<TurnOutcome> => {
    // Registered before the connection resolve and the context gather, so a Stop ends them as well as the round. The
    // turn's trigger is its principal (`resolveTurnIdentity`). SCOPE-OWNED (`using`): released at every exit.
    using handle = deps.activeTurns.register(chatId, principal.userId);
    const committed = await unlessStopped(handle.signal, () =>
      commitUserTurn(ctx, deps, { principal, chatId, content, attachmentAssetIds, attachmentNames, timeZone, signal: handle.signal }),
    );
    if (committed === null) {
      return stoppedOutcome(handle.signal);
    }
    const { membership, room, identity, connection, group, userView, built, claim } = committed;
    // Only what this body still reads on its own — the shared prep block comes off `built` itself now.
    const { chatBehavior, respondsToLatestUserTurn, macroRegistry, userMacroDraws } = built;

    // A release that holds the claim is already answering this room, this line included.
    using replyClaim =
      group.waitForEveryone && !(await holdsForOthers(ctx, chatId, room.presentHumanUserIds, userView)) ? claimReply(deps.replyClaims, chatId) : null;
    if (group.waitForEveryone && replyClaim === null) {
      return stripMessagesForViewer({ messages: [userView], aborted: false }, membership, await reasoningHostOnlyFor(ctx, chatId, membership));
    }

    // Host-offline → DEFER the AI response (Part III §5): the member's message is durable canon, but the owed
    // AI turn cannot run on the host's dark box, so it queues instead of running. The user row stands alone.
    if (
      await deferIfHostOffline(ctx, {
        principalUserId: principal.userId,
        triggeredBy: identity.triggeredBy,
        runAsUserId: identity.runAsUserId,
        chatId,
        messageId: userView.id,
        timeZone,
      })
    ) {
      // The user's own row carries no model-emitted hidden content OR reasoning, but route it through the ONE
      // §3.6 return projection anyway (host-identity fast-path) so every `send` exit strips uniformly.
      return stripMessagesForViewer({ messages: [userView], aborted: false }, membership, await reasoningHostOnlyFor(ctx, chatId, membership));
    }

    const base: RoundBase = {
      claim,
      ...sharedTurnPrepFields({ built, identity, connection, toolRecurseLimit: membership.chat.metadata.toolRecurseLimit }),
      kind: "send",
      respondsToLatestUserTurn,
      // WAVE MU: the per-turn user-macro registry + the fresh draw record — shared across the round's speakers
      // (buildSpeakerPrep spreads the base), so every committed variant persists the same draws.
      ...prepMacroFields(macroRegistry, userMacroDraws),
      signal: handle.signal,
    };

    const round = await runAiRound(ctx, deps, {
      base,
      chainContext: built.chainAssembleContext,
      group,
      room,
      signal: handle.signal,
      forcedIds: deps.turnEngine.resolveMentions(content, room.speakerCandidates),
      mentionedIds: deps.turnEngine.resolveNameMentions(content, room.speakerCandidates),
      banLast: banLastFor(group, true),
    });
    // §3.6 RETURN PROJECTION: the assistant reply in `round.messages` carries the model's hidden spans; a
    // NON-HOST member who ran this turn must not receive the truth bytes in the HTTP return (the bus + list
    // reads already strip — this closes the mutation-return sibling). The host reads verbatim.
    const outcome = await assembleSendResult(auto, {
      frame: { principal, chatId, timeZone, signal: handle.signal, logger: ctx.logger, newTurnId: ctx.newChatTurnId },
      userView,
      round,
      behavior: chatBehavior,
    });
    return stripMessagesForViewer(outcome, membership, await reasoningHostOnlyFor(ctx, chatId, membership));
  };
}

/** `commitMessage` — the "Simple Send" / post-without-generate lever (D56): commit the user row WITHOUT firing
 *  the AI turn. It is `send`'s COMMIT half (the shared {@link commitUserTurn}: membership gate + trust
 *  boundaries + persist + first-user-turn greeting freeze + rpg user-commit) and NOTHING more — no
 *  arbitration, no round, no auto-behaviors, and (there being no owed turn) no host-offline defer. Returns the
 *  committed user row through the §3.6 return projection (a member's own row carries no hidden/reasoning bytes,
 *  but strip uniformly). A real user beat: the rpg user-commit locks in the prior assistant's snapshot. */
function createCommitMessage(ctx: ChatContext, deps: TurnDeps): ChatService["commitMessage"] {
  return async ({ principal, chatId, content, attachmentAssetIds, attachmentNames, timeZone }: CommitMessageParams): Promise<TurnOutcome> => {
    // No turn runs, so no Stop handle exists: only shutdown ends this commit's resolve and gather.
    const { membership, userView } = await commitUserTurn(ctx, deps, {
      principal,
      chatId,
      content,
      attachmentAssetIds,
      attachmentNames,
      timeZone,
      signal: ctx.backgroundSignal,
    });
    return stripMessagesForViewer({ messages: [userView], aborted: false }, membership, await reasoningHostOnlyFor(ctx, chatId, membership));
  };
}

/** `forceCharacterTurn` — host-only. Force a present roster character to speak next (per-speaker; no user
 *  row). Eligibility is presence-only (`leftSeq === null`) — a muted member is still force-summonable, since
 *  mute only excludes from natural/smart auto-selection, not an explicit host override. A non-member / left /
 *  unknown target is a leak-free NOT_FOUND.
 *
 *  ACCEPTS its slot like the auxiliary turns ({@link withAcceptedSlot}) — it is a turn-STARTING verb with the
 *  same late-open wall: `turnStarted` lands only after the connection resolve + `buildTurnContext` (memory
 *  recall), so the host clicked "summon" and the room showed nothing for the whole of that window. The slot is
 *  a FRESH reply (`targetMessageId: null` — nothing to ghost over), but its speaker IS known at the accept
 *  instant (the host named them), so unlike `generate` it accepts carrying the character id. Totality: the
 *  pre-engine resolve is closed by `withAcceptedSlot`, and the round's engine turn carries `acceptedTurnId` so
 *  the engine's pre-start refusals close the slot too — including the `locked` one `driveRound` SWALLOWS, which
 *  on this path is the only closer there is (the verb returns a normal empty round). */
function createForceCharacterTurn(ctx: ChatContext, deps: TurnDeps): ChatService["forceCharacterTurn"] {
  return async ({ principal, chatId, characterId, timeZone }: ForceCharacterTurnParams): Promise<TurnOutcome> => {
    const membership = await requireHost(ctx, principal, chatId);
    const room = await loadRoom(ctx, deps, chatId, { anchorPersonaId: membership.chat.anchorPersonaId });
    const identity = deps.turnEngine.resolveTurnIdentity({
      principalUserId: principal.userId,
      hostUserId: room.hostUserId,
    });
    const target = room.speakerCandidates.find((c) => c.ref.characterId === characterId);
    // Presence-only (leftSeq === null), not the stricter isArbiterEligible: a host can force-turn a muted member.
    const present = room.candidates.some((c) => c.ref.characterId === characterId && c.leftSeq === null);
    if (target === undefined || !present) {
      throw new ChatNotFoundError(chatId);
    }
    // A forced reply is a generated turn and claims like one (D166): after the host and seat gates, so a
    // refused force never claims, and before any engine write, which retained accounting refuses on a husk.
    const claim = await deps.claimChat(membership.admission);
    // ACCEPTED: the caller is the host and the named character holds a present seat, so this turn IS happening
    // — open the client's slot NOW, before the connection resolve + the multi-second context build. Ordered
    // AFTER the NOT_FOUND throw above so a bad character id never opens a slot at all.
    const turnId = ctx.newChatTurnId();
    using handle = deps.activeTurns.register(chatId, identity.triggeredBy);
    const accepted = await withAcceptedSlot(
      deps,
      { chatId, turnId, kind: "force", speakerCharacterId: characterId, targetMessageId: null },
      handle.signal,
      async () => {
        const resolved = await deps.resolveConnection({ funderUserId: identity.funderUserId, signal: handle.signal });
        return {
          connection: resolved,
          built: await buildTurnContext(ctx, deps, {
            chatId,
            runAsUserId: identity.runAsUserId,
            funderUserId: identity.funderUserId,
            model: resolved.model,
            kind: "force",
            characterIds: room.characterIds,

            mutedSpeakerKeys: room.mutedSpeakerKeys,
            personaIds: room.personaIds,
            presentHumanUserIds: room.presentHumanUserIds,
            humanSeats: room.humanSeats,
            anchorPersonaId: membership.chat.anchorPersonaId,
            trigger: humanTrigger(principal.userId, membership.activePersonaId),
            automationDepth: 0,
            // The Ruling-B host `{{char}}` (joined candidate names / solo single) for the rpg steeringNote render (chat owns it).
            candidateCharForHostRow: joinedCandidateName(room.speakerCandidates),
            chatMetadata: membership.chat.metadata,
            timeZone,
            signal: handle.signal,
          }),
        };
      },
    );
    if (accepted === null) {
      return stoppedOutcome(handle.signal);
    }
    const { connection, built } = accepted;
    const group = asPerSpeaker(membership.chat.metadata.group ?? DEFAULT_GROUP_CONFIG);
    const base: RoundBase = {
      claim,
      ...sharedTurnPrepFields({ built, identity, connection, toolRecurseLimit: membership.chat.metadata.toolRecurseLimit }),
      kind: "force",
      signal: handle.signal,
      // The accept above opened the client's slot, so the engine's PRE-START refusals owe it a `turnAborted`
      // (`closePreStartRefusal`) instead of the historical bus-silent throw.
      acceptedTurnId: turnId,
    };
    const round = await deps.turnEngine.driveRound({
      engine: deps.engine,
      base,
      group,
      speakers: [target],
      groupCharacterId: null,
      narratorSpeakerName: target.name,
      // A FORCED single speaker rides the `asPerSpeaker`-coerced config — never the narrator arm, so
      // there are no seated characters to name.
      narratorMemberNames: [],
    });
    return {
      messages: round.messages,
      aborted: round.aborted,
      ...(round.abortReason !== undefined ? { abortReason: round.abortReason } : {}),
    };
  };
}

/** `abort` — cancel the caller's in-flight turn(s) for the chat. Owner-only: a caller who owns none while
 *  another user's turn is in flight is refused `not_turn_owner`. A no-in-flight abort is an idempotent no-op.
 *
 *  TWO REGISTRIES, deliberately. `activeTurns` holds the GENERATION, and its entry is released the moment the
 *  engine turn returns — but the rpg STATE ROUND is fired fire-and-forget from inside that turn body and then
 *  runs for another 0.8-2.9s with a model call of its own. By then `activeTurns.abort` iterates a set the turn
 *  has already left and signals nobody, so a Stop would cancel the generation and let the state round bill on.
 *  `cancelStateRounds` is the second reach that closes it (full timeline: `ChatRpgOps.cancelStateRounds`).
 *
 *  Both are OWNER-SCOPED the same way, and the refusal reads BOTH counts: a caller whose generation already
 *  finished but whose state round is still running owns something abortable, so cancelling it must not be
 *  mistaken for the `not_turn_owner` case. */
function createAbort(ctx: ChatContext, deps: TurnDeps): ChatService["abort"] {
  return async ({ principal, chatId }: AbortParams): Promise<void> => {
    await requireParticipant(ctx, principal, chatId);
    const { aborted, foreignInFlight } = deps.activeTurns.abort(chatId, principal.userId);
    const rpg = ctx.rpg; // narrowed via a local (the engine's `fireRpg*` precedent) — null = rpg is not wired
    const stateRounds = rpg === null ? 0 : rpg.cancelStateRounds(chatId, principal.userId);
    if (aborted === 0 && stateRounds === 0 && foreignInFlight) {
      throw new ChatOperationError(CHAT_OP_CODES.notTurnOwner, `chat ${chatId}: cannot abort a turn you do not own`);
    }
  };
}

// The single-speaker auxiliary turns (swipe / continue / impersonate / generate) target one slot/speaker
// (no arbitration/round) and share a preamble + a registered engine run.

/** The resolved single-turn substrate — assumes `requireParticipant`/`requireHost` already ran. */
interface TurnBase {
  /** The claim the base took on the room, which the auxiliary turn commits under. */
  readonly claim: RoomClaim;
  readonly room: Room;
  readonly identity: { readonly triggeredBy: UserId; readonly funderUserId: ConsentingHostId; readonly runAsUserId: ConsentingHostId };
  readonly connection: Resolved<"chat">;
  readonly assembleContext: AssembleContext;
  readonly memoryConfig: MemoryConfig | null | undefined;
  /** The round-level recall inputs for the engine's per-speaker witnessed re-run (D6); threaded onto each
   *  auxiliary prep. `null` ⇒ no per-speaker recall (round-level `memory` stands). */
  readonly memoryRecall: MemoryRecallInputs | null;
  readonly regexNotices: RegexNoticeEpisode;
  /** The host's resolved turn-behavior arm — the custom stops each auxiliary prep threads onto
   *  the request. Defaulted to all-off. */
  readonly chatBehavior: ChatBehaviorInputs;
  /** A game turn's gather-contributed tool names (D58) — threaded onto each auxiliary prep's
   *  `attachedToolNames`. Empty for a non-game turn / until the rpg registry lands (byte-identical). */
  readonly attachedToolNames: readonly string[];
  /** A game turn's gather-contributed TERMINAL tools (R1) — threaded onto each PERSISTING auxiliary prep
   *  (swipe/continue/generate); `undefined` for a non-game / non-folded turn. */
  readonly terminalTools: readonly ChatTool[] | undefined;
  /** The M2 card wire knob (parity-plus §3.5) — threaded onto each auxiliary prep. `undefined` for a non-game
   *  turn (no window — every stored card rides whole); a game contributes a number, `0` = every card stubs. */
  readonly cardKeepLastX: number | undefined;
  /** D58 slot-adjacency: does this auxiliary turn's slot directly respond to the latest user
   *  message (only `swipe` of the die-response can — the rest are false)? Threaded onto the prep. */
  readonly respondsToLatestUserTurn: boolean;
  /** The per-turn user-macro registry (WAVE MU) — threaded onto the aux prep's `macroRegistry`; `null` ⇒ no
   *  user macros (byte-identical). */
  readonly macroRegistry: MacroRegistry | null;
  /** The per-turn user-macro FREEZE registry (WAVE MU) — currently unused by the aux verbs (no greeting-freeze
   *  path), carried for shape-parity with `BuiltTurnContext`; `null` ⇒ no user macros. */
  readonly freezeMacroRegistry: MacroRegistry | null;
  /** The turn's effective user-macro draw record (frozen ∪ fresh) — persisted on the committed variant;
   *  `null` ⇒ the turn drew nothing. On swipe/continue it is the REPLAYED record (the frozen draws in force). */
  readonly userMacroDraws: UserMacroDraws | null;
}

/** Resolves the {@link TurnBase} for an auxiliary turn. The AI runs as the host. These turns add no new user
 *  line, so there is no `pendingUserText` to fold into the WI haystack. */
async function resolveTurnBase(
  ctx: ChatContext,
  deps: TurnDeps,
  args: {
    readonly principal: SendParams["principal"];
    readonly chatId: ChatId;
    readonly kind: TurnKind;
    readonly anchorPersonaId: PersonaId | null;
    /** THIS chat's parsed `metadata` blob — threaded straight through to `buildTurnContext` (the B1 knob's
     *  room half). Rides beside `anchorPersonaId` for the same reason: both come off the chat row every
     *  caller here has already loaded. */
    readonly chatMetadata: ChatMetadata;
    /** WHO drives this turn ({@link TurnTrigger}) — binds prompt-config `{{user}}` to the speaker. REQUIRED;
     *  a turn with no live triggering human states `{kind:"none"}` (the retired absent arm bound
     *  `personaIds[0]`, a presence-order-arbitrary bystander). */
    readonly trigger: TurnTrigger;
    /** D58 slot-adjacency verdict (only `swipe` of the die-response passes true). Default false. */
    readonly respondsToLatestUserTurn?: boolean | undefined;
    /** The slot this turn REGENERATES (swipe only — `continue` extends the slot and reads through it). VER-1b. */
    readonly regenSlotMessageId?: MessageId | undefined;
    readonly guided?: GuidedSteer | undefined;
    /** The target slot's persisted user-macro draws (WAVE MU) — swipe/continue replay them byte-exact so the
     *  re-generation resolves the identical draw. Absent (generate) ⇒ a fresh draw. */
    readonly frozenUserMacroDraws?: UserMacroDraws | undefined;
    readonly timeZone: IanaTimeZone | undefined;
    /** The caller's own refusal over the loaded room (generate's named speaker), run before the claim. */
    readonly admitRoom?: ((room: Room) => void) | undefined;
    /** The caller's membership gate's proof, which the claim spends. */
    readonly admission: RoomAdmission;
    /** The turn's registered Stop signal, which ends the resolve and the gather. */
    readonly signal: AbortSignal;
  },
): Promise<TurnBase> {
  const { principal, chatId } = args;
  const room = await loadRoom(ctx, deps, chatId, { anchorPersonaId: args.anchorPersonaId });
  args.admitRoom?.(room);
  // Every generated turn claims (D166) -- the four callers (swipe / continue / impersonate / generate) share
  // this base, so the claim cannot be forgotten on one of them. After every refusal of the request: each caller
  // ran its own guards, and the room and its speaker check passed above. The connection resolve and the engine
  // may still refuse on room state after it. Before any engine write.
  const claim = await deps.claimChat(args.admission);
  const identity = deps.turnEngine.resolveTurnIdentity({
    principalUserId: principal.userId,
    hostUserId: room.hostUserId,
  });
  const connection = await deps.resolveConnection({ funderUserId: identity.funderUserId, signal: args.signal });
  const {
    assembleContext,
    memoryConfig,
    memoryRecall,
    regexNotices,
    chatBehavior,
    attachedToolNames,
    terminalTools,
    respondsToLatestUserTurn,
    macroRegistry,
    freezeMacroRegistry,
    userMacroDraws,
    cardKeepLastX,
  } = await buildTurnContext(ctx, deps, {
    chatId,
    runAsUserId: identity.runAsUserId,
    funderUserId: identity.funderUserId,
    model: connection.model,
    kind: args.kind,
    characterIds: room.characterIds,

    mutedSpeakerKeys: room.mutedSpeakerKeys,
    personaIds: room.personaIds,
    presentHumanUserIds: room.presentHumanUserIds,
    humanSeats: room.humanSeats,
    anchorPersonaId: args.anchorPersonaId,
    trigger: args.trigger,
    // Every verb that builds its base here is human-driven, a cascade root.
    automationDepth: 0,
    ...(args.respondsToLatestUserTurn !== undefined ? { respondsToLatestUserTurn: args.respondsToLatestUserTurn } : {}),
    ...(args.regenSlotMessageId !== undefined ? { regenSlotMessageId: args.regenSlotMessageId } : {}),
    guided: args.guided,
    ...(args.frozenUserMacroDraws !== undefined ? { frozenUserMacroDraws: args.frozenUserMacroDraws } : {}),
    // The Ruling-B host `{{char}}` (joined candidate names / solo single) for the rpg steeringNote render (chat owns it).
    candidateCharForHostRow: joinedCandidateName(room.speakerCandidates),
    chatMetadata: args.chatMetadata,
    timeZone: args.timeZone,
    signal: args.signal,
  });
  return {
    claim,
    room,
    identity,
    connection,
    assembleContext,
    memoryConfig,
    memoryRecall,
    regexNotices,
    chatBehavior,
    attachedToolNames,
    terminalTools,
    respondsToLatestUserTurn,
    macroRegistry,
    freezeMacroRegistry,
    userMacroDraws,
    cardKeepLastX,
  };
}

/** A turn prep whose verb has emitted `turnAccepted`. */
type AcceptedPrep = Omit<TurnPrep, "signal"> & { readonly acceptedTurnId: ChatTurnId };

/** Runs one engine turn on the verb's active-turns registration, which the verb registered before its resolve so a
 *  Stop reaches the whole turn. The caller owns `handle`. The outcome is §3.6-projected for the CALLER: a non-host
 *  member who ran the turn (swipe/continue/generate) never receives the assistant reply's hidden spans in the return
 *  payload — the ONE tail the auxiliary verbs share, so the strip can't be forgotten per-verb.
 *
 *  EVERY caller has already ACCEPTED its turn ({@link withAcceptedSlot}), so the prep's type requires
 *  `acceptedTurnId` — another auxiliary verb cannot forget it and leave the engine's pre-start refusals (lock
 *  contention / consent / budget / a missing target) stranding an open client slot. */
async function runOnHandle(
  ctx: ChatContext,
  deps: TurnDeps,
  handle: ActiveTurnHandle,
  { viewer, prep }: { readonly viewer: { readonly role: ParticipantRoleState }; readonly prep: AcceptedPrep },
): Promise<TurnOutcome> {
  const outcome = await deps.engine.runTurn({ ...prep, signal: handle.signal });
  // P3 (§3.6): a member who ran a DECEPTION-active game turn also loses the reasoning channel in the return
  // (resolved once via the injected rpg op; `false` for a host / non-deception chat).
  return stripMessagesForViewer(outcome, viewer, await reasoningHostOnlyFor(ctx, prep.claim.chatId, viewer));
}

/** The shape for an auxiliary turn voicing a known roster character. Returns undefined (⇒ ctx primary) when
 *  the name can't be resolved (a deleted character). */
function speakerShapeFor(room: Room, characterId: CharacterId | null): TurnPrep["shape"] {
  if (characterId === null) {
    return; // a non-character slot has no per-speaker character shape.
  }
  const name = room.speakerCandidates.find((c) => c.ref.characterId === characterId)?.name;
  if (name === undefined || name.length === 0) {
    return;
  }
  return {
    output: "per-speaker",
    cardScope: "merged",
    scopedTargetId: null,
    speakerName: name,
    speakerRef: { characterId },
  };
}

// THE AUXILIARY TURNS' ACCEPTANCE. Each turn-initiating verb (swipe / continueTurn / generate / send)
// accepts at its OWN acceptance instant, carrying the REAL `targetMessageId`
// (`ChatBusEvent.turnAccepted`'s ghost-slot field) — rather than relying solely on the engine's
// `turnStarted`, which lands only AFTER `resolveTurnBase`: room + identity + connection resolve, context
// assembly, MEMORY RECALL (embed → vector search → rerank), the macro registry, then the per-chat lock.
// Until that event the client slot is `idle`; that resolution window is unbounded by construction (it
// scales with load, recall latency, and lock contention), so a client that waits for it alone sees no
// feedback for however long resolution takes.
//
// TOTAL RESOLUTION is the price, and it is split at the ONE seam that can prove it — whether `turnStarted`
// fired:
//   • BEFORE the engine (the resolve + the verb's own post-resolve validation): {@link withAcceptedSlot}
//     closes the slot with `turnAborted` on any throw.
//   • INSIDE the engine (lock contention · consent · budget · a missing persist target — all shared with
//     `send`): the prep carries `acceptedTurnId`, and the engine's
//     `closePreStartRefusal` closes it. Only the engine knows `turnStarted` never fired; a verb-level catch
//     around `runTurn` would DOUBLE-emit on every post-start fault (the engine already emits there).
// The NOT_FOUND target throw needs no closer: the target load is ordered BEFORE the accept, so a bad slot id
// never opens one.
//
// `forceCharacterTurn` follows the same wall with one structural difference: it
// drives a ROUND rather than calling `runRegistered`, so its engine-side half is an `acceptedTurnId` stamp on the
// `RoundBase` (see the verb). That difference matters — `driveRound` SWALLOWS a `locked` refusal, so on that
// path the engine's close is the ONLY thing that resolves the slot.

/** Opens the client's turn slot at the verb's ACCEPTANCE instant and guarantees the PRE-ENGINE half of its
 *  total resolution: `resolve` runs inside under the turn's registered `signal`. A Stop that ends it closes the slot
 *  with `turnAborted` under the registry's reason and returns `null`; any other throw closes it with `reason:"error"`
 *  before it propagates. Everything from `engine.runTurn` onward is closed by the ENGINE (see the block above).
 *
 *  `automationDepth: 0` — every verb that accepts through here is human-plane by construction (swipe / continueTurn /
 *  generate / forceCharacterTurn all take a `principal`; the automation seam is `requestTurn`, which accepts through
 *  `runAiRound`). */
async function withAcceptedSlot<T>(
  deps: TurnDeps,
  slot: {
    readonly chatId: ChatId;
    readonly turnId: ChatTurnId;
    readonly kind: TurnKind;
    /** The slot's speaker when the verb already knows it (swipe/continue read it off the target row); null
     *  when it is not resolved yet — `turnStarted` re-opens the slot with the resolved speaker. */
    readonly speakerCharacterId: CharacterId | null;
    /** The GHOST SLOT: the message this turn rerolls/extends. Null for a fresh reply (`generate`). */
    readonly targetMessageId: MessageId | null;
  },
  signal: AbortSignal,
  resolve: () => Promise<T>,
): Promise<T | null> {
  await deps.emit({
    type: "turnAccepted",
    chatId: slot.chatId,
    turnId: slot.turnId,
    intent: KIND_TO_INTENT[slot.kind],
    speakerCharacterId: slot.speakerCharacterId,
    targetMessageId: slot.targetMessageId,
  });
  const resolved = await closeSlotOnThrow(deps, slot, () => unlessStopped(signal, resolve));
  if (resolved === null) {
    const reason = registryAbortReason(signal);
    await deps.emit({ type: "turnAborted", chatId: slot.chatId, turnId: slot.turnId, intent: KIND_TO_INTENT[slot.kind], reason, automationDepth: 0 });
  }
  return resolved;
}

/** Runs a turn's pre-engine work (the connection resolve, the context gather) under its registered Stop `signal`.
 *  A throw after a Stop ends the work as `null`; any other throw propagates. */
async function unlessStopped<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (err) {
    if (signal.aborted) {
      return null;
    }
    throw err;
  }
}

/** A turn its owner stopped before the engine ran: nothing was written by the turn, under the registry's reason. */
function stoppedOutcome(signal: AbortSignal): TurnOutcome {
  return { messages: [], aborted: true, abortReason: registryAbortReason(signal) };
}

/** The pre-engine GUARD half of {@link withAcceptedSlot}: a throw from `work` closes the already-accepted slot
 *  with `turnAborted` before it propagates. Used directly for pre-engine work that runs after the accept's own
 *  resolve (generate's speaker arbitration). */
async function closeSlotOnThrow<T>(
  deps: TurnDeps,
  slot: { readonly chatId: ChatId; readonly turnId: ChatTurnId; readonly kind: TurnKind; readonly automationDepth?: number | undefined },
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (err) {
    await deps.emit({
      type: "turnAborted",
      chatId: slot.chatId,
      turnId: slot.turnId,
      intent: KIND_TO_INTENT[slot.kind],
      reason: "error",
      automationDepth: slot.automationDepth ?? 0,
    });
    throw err;
  }
}

/** `swipe` — reroll an assistant slot: regenerate from the context before the slot and append the result as
 *  a new selected variant. A guided rewrite also reads the slot's selected reply. `regenerate` is swipe on the
 *  last assistant message. A non-assistant / missing target is NOT_FOUND. */
function createSwipe(ctx: ChatContext, deps: TurnDeps): AcceptedSwipe {
  return async ({ principal, chatId, messageId, guided, timeZone }: SwipeParams, turnId: ChatTurnId): Promise<TurnOutcome> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    // RECORDED TWIN: `continueTurn` opens with the same guard. Two sites, and each one's COMMENT is
    // the point — the leak-free NOT_FOUND means something different per verb (swipe-append vs extend-in-place)
    // and the two other `role !== "assistant"` guards in this file check a different shape entirely. A
    // `requireAssistantSlot` helper would be one line of savings and one lost explanation apiece.
    // Chat-scoped load: a messageId from another chat matches nothing, so a member can't swipe-append another room's canon.
    const target = await loadSlotTarget(ctx.db, chatId, messageId);
    if (target === undefined || target.role !== "assistant") {
      throw new ChatNotFoundError(chatId);
    }
    if (guided?.action === "rewrite" && (guided.input ?? "").trim() === "" && (guided.rewriteToggles ?? []).length === 0) {
      throw new ChatOperationError(CHAT_OP_CODES.emptyRewriteSteer, `message ${messageId}: a rewrite needs a steer or a picked toggle`);
    }
    // D58: a swipe re-feeds the SAME queued d20 ONLY when it regenerates the slot that directly
    // responds to the die-bearing latest user message (no swipe-fishing for a better roll; a swipe of an older
    // slot, or after a later reply landed, is ineligible).
    const respondsToLatestUserTurn = await loadIsReplyToLatestUserMessage(ctx.db, chatId, messageId);
    // ACCEPTED: the target is real and the caller is a member, so this swipe IS happening — open the client's
    // ghost slot on `messageId` NOW, before the multi-second `resolveTurnBase`. Ordered AFTER the NOT_FOUND
    // throw above so a bad slot id never opens a slot at all.
    // Registered before the resolve, so a Stop reaches the connection resolve and the gather as well as the engine.
    using handle = deps.activeTurns.register(chatId, principal.userId);
    const signal = handle.signal;
    const slot = { chatId, turnId, kind: "swipe", speakerCharacterId: target.characterId, targetMessageId: messageId } as const;
    const built = await withAcceptedSlot(deps, slot, signal, () =>
      resolveTurnBase(ctx, deps, {
        admission: membership.admission,
        signal,
        principal,
        chatId,
        kind: "swipe",
        anchorPersonaId: membership.chat.anchorPersonaId,
        chatMetadata: membership.chat.metadata,
        trigger: humanTrigger(principal.userId, membership.activePersonaId),
        respondsToLatestUserTurn,
        // VER-1b: this turn REGENERATES `messageId` — the slot whose currently-selected variant is the one being
        // abandoned. The gather cuts the tracked state before it, exactly as the canon context is cut here.
        regenSlotMessageId: messageId,
        guided,
        timeZone,
        // WAVE MU: replay the slot's persisted draw record so this swipe resolves the IDENTICAL random-pick draw.
        // RECORDED TWIN: continue's gather ends on the same spread + closing punctuation. That is a
        // FORMATTING coincidence of two independent argument lists, not a shared decision — the six lines
        // jscpd pairs here carry different `kind`, different trigger and a different regen field above them.
        ...(target.macroDraws !== null ? { frozenUserMacroDraws: target.macroDraws } : {}),
      }),
    );
    if (built === null) {
      return stoppedOutcome(signal);
    }
    const { room, identity, connection, macroRegistry, userMacroDraws } = built;
    const shape = speakerShapeFor(room, target.characterId);
    return await runOnHandle(ctx, deps, handle, {
      viewer: membership,
      prep: {
        claim: built.claim,
        acceptedTurnId: turnId,
        ...sharedTurnPrepFields({ built, identity, connection, toolRecurseLimit: membership.chat.metadata.toolRecurseLimit }),
        kind: "swipe",
        respondsToLatestUserTurn,
        ...prepMacroFields(macroRegistry, userMacroDraws),
        speakerCharacterId: target.characterId,
        // A rewrite revises the reply it replaces, so the model reads that reply; a plain reroll must not see it.
        persist: { mode: "append-variant", targetMessageId: messageId, readsTarget: guided?.action === "rewrite" },
        ...(shape !== undefined ? { shape } : {}),
      },
    });
  };
}

// continueTurn: extend the tail assistant message in place, snapshotting for undo.
/** `continueTurn` — extend an assistant slot's selected variant in place: the model sees the canon THROUGH the
 *  slot (+ a continue nudge) and the generated text is APPENDED to the variant, snapshotting `preContinue*` so
 *  `undoContinue` can restore it (D26). A non-assistant / missing target is a leak-free NOT_FOUND. */
function createContinueTurn(ctx: ChatContext, deps: TurnDeps): AcceptedContinue {
  return async ({ principal, chatId, messageId, guided, timeZone }: ContinueTurnParams, turnId: ChatTurnId): Promise<TurnOutcome> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    // Chat-scoped load: a messageId from another chat matches nothing, so a member can't continue-append another room's canon.
    const target = await loadSlotTarget(ctx.db, chatId, messageId);
    if (target === undefined || target.role !== "assistant") {
      throw new ChatNotFoundError(chatId);
    }
    // ACCEPTED (same instant as swipe's): the target is real, so the client's ghost slot for `messageId` opens
    // before `resolveTurnBase`, not after. A bad slot id threw above and never opened one.
    using handle = deps.activeTurns.register(chatId, principal.userId);
    const signal = handle.signal;
    const slot = { chatId, turnId, kind: "continue", speakerCharacterId: target.characterId, targetMessageId: messageId } as const;
    const built = await withAcceptedSlot(deps, slot, signal, () =>
      resolveTurnBase(ctx, deps, {
        admission: membership.admission,
        signal,
        principal,
        chatId,
        kind: "continue",
        anchorPersonaId: membership.chat.anchorPersonaId,
        chatMetadata: membership.chat.metadata,
        trigger: humanTrigger(principal.userId, membership.activePersonaId),
        guided,
        timeZone,
        // WAVE MU: a continue replays the slot's draw record so its extension prompt carries the same drawn values.
        ...(target.macroDraws !== null ? { frozenUserMacroDraws: target.macroDraws } : {}),
      }),
    );
    if (built === null) {
      return stoppedOutcome(signal);
    }
    const { room, identity, connection, assembleContext, macroRegistry, userMacroDraws } = built;
    const shape = speakerShapeFor(room, target.characterId);
    return await runOnHandle(ctx, deps, handle, {
      viewer: membership,
      prep: {
        claim: built.claim,
        acceptedTurnId: turnId,
        ...sharedTurnPrepFields({ built, identity, connection, toolRecurseLimit: membership.chat.metadata.toolRecurseLimit }),
        kind: "continue",
        ...prepMacroFields(macroRegistry, userMacroDraws),
        speakerCharacterId: target.characterId,
        // RENDERED (macro path parity): continue carries no `{{person}}` today; the registry render is a safe no-op
        // that substitutes any `{{user}}/{{char}}` an edited/ST-imported continue nudge holds.
        appendUserTurn: nudgeOf(deps.assembly.resolveNudgeText, assembleContext, "continueNudge", {
          random: deps.prng,
          ...(macroRegistry !== null ? { registry: macroRegistry } : {}),
        }),
        // The continue nudge is the FALLBACK spelling of "keep going" for a wire that cannot continue the
        // model's own trailing row. On a wire that CAN (`turns.assistantPrefill`), the pipeline drops it and
        // delivers the partial assistant row itself — the model extends the actual sentence instead of being
        // asked, as a user, to write a new message that resumes it.
        appendUserTurnIsContinuationFallback: true,
        persist: { mode: "continue", targetMessageId: messageId },
        ...(shape !== undefined ? { shape } : {}),
      },
    });
  };
}

/** Fold N caller signals into a controller WE own by re-aborting it with NO argument, and return the detach.
 *  The reason is deliberately dropped rather than propagated (`AbortSignal.any` would carry it): this signal
 *  reaches a provider request, and the transport classifier decides `aborted` vs retryable-`server` by regex
 *  over the error's name+message, so a foreign abort reason can turn a deliberate cancellation into a re-run.
 *  The law's one home is `infra/providers/backends/http/abort-flatten.ts` (sealed to domain — this is the same
 *  fold spelled locally, as `domain/rpg/flush-barrier.ts` does). An ALREADY-aborted source aborts
 *  synchronously, so a call entered post-cancel never reaches the wire. */
function foldCancellation(controller: AbortController, sources: readonly AbortSignal[]): () => void {
  const onAbort = (): void => controller.abort();
  const attached = sources.flatMap((source) => {
    if (source.aborted) {
      controller.abort();
      return [];
    }
    source.addEventListener("abort", onAbort, { once: true });
    return [source];
  });
  return (): void => {
    for (const source of attached) {
      source.removeEventListener("abort", onAbort);
    }
  };
}

/** A single-producer/single-consumer bridge from the engine's `onText` CALLBACK to an async generator: the
 *  generation pushes text deltas via `push`, the generator drains them in order, and `close()` ends the drain.
 *  Backpressure-free (chat deltas are tiny + bounded); a LOCAL queue, NOT the transport bus channel — this is a
 *  one-shot, single-consumer stream with no durability/replay/fan-out (so it never rides the shared EventEmitter
 *  home). The consumer parks on `arrival` (re-armed after each wake), so a yield fires per delta, not batched. */
interface DeltaBridge {
  readonly push: (delta: string) => void;
  readonly close: () => void;
  readonly drain: () => AsyncGenerator<string>;
}

function createDeltaBridge(): DeltaBridge {
  const queue: string[] = [];
  let done = false;
  let wake: (() => void) | null = null;
  /** Mint the next "arrival" barrier, parking its resolver in `wake`. Single-slot: one consumer only. */
  const arm = (): Promise<void> => {
    const { promise, resolve } = Promise.withResolvers<void>();
    wake = resolve;
    return promise;
  };
  // The "next arrival" promise — resolved by push/close, then re-armed.
  let arrival = arm();
  const signalArrival = (): void => {
    const w = wake;
    if (w !== null) {
      wake = null;
      arrival = arm();
      w();
    }
  };
  async function* drain(): AsyncGenerator<string> {
    let draining = true;
    while (draining) {
      const next = queue.shift();
      if (next !== undefined) {
        yield next;
      } else if (done) {
        draining = false;
      } else {
        await arrival;
      }
    }
  }
  return {
    push: (delta): void => {
      queue.push(delta);
      signalArrival();
    },
    close: (): void => {
      done = true;
      signalArrival();
    },
    drain,
  };
}

/** `impersonateStream` — STREAM the user's next line (active persona's voice) into the composer as it
 *  generates, yielding text deltas. Persists NOTHING: no user slot, no canon, no bus event — the user reviews
 *  the drafted line in the composer and commits it with a normal send. Replaced the persisting `impersonate`
 *  turn (flash-and-vanish on the post-commit refetch race) + its one-shot draft predecessor (text plopped in
 *  all at once).
 *
 *  THREE CANCELLATION SOURCES, ONE CONTROLLER. A draft is a generation on the room's model — it costs
 *  the same GPU and the same money as a turn — so it must be stoppable by every door that stops one:
 *   1. `activeTurns` — the registry `abort(chatId, caller)` walks. This is the room's Stop control, and a
 *      generation that never registers is unreachable from it no matter what the transport does. Registered
 *      with `using`, so the entry is released at EVERY exit of this generator, finalization included.
 *   2. the caller's `signal` — the transport's own teardown (the tRPC subscription's).
 *   3. GENERATOR FINALIZATION — the consumer stopping its `for await` (a closed composer, a returned
 *      iterator). Nothing else observes that: the registration's release does not cancel, so without the
 *      `finally` below the run keeps generating and billing for a composer nobody is watching.
 *  They fold into ONE controller by RE-ABORTING it with no argument rather than `AbortSignal.any` — this
 *  signal is threaded onto a provider request, and `.any` propagates the source's `reason`, which the
 *  transport classifier reads as a retryable fault ("timeout"/"connection") and RE-RUNS. That law's home is
 *  `infra/providers/backends/http/abort-flatten.ts`; `domain/rpg/flush-barrier.ts` folds the same way for the
 *  same reason (providers is sealed to domain, so the fold is spelled, not imported). */
function createImpersonateStream(ctx: ChatContext, deps: TurnDeps): ChatService["impersonateStream"] {
  return async function* ({ principal, chatId, guided, signal, timeZone }: ImpersonateStreamParams): AsyncGenerator<ImpersonateStreamDelta> {
    const membership = await requireParticipant(ctx, principal, chatId);
    // Registered BEFORE the resolve and released at every exit (`using`), so the room's Stop control can reach this
    // draft for its whole life, its connection resolve and gather included; the caller's signal folds into the same
    // controller (see the header).
    using handle = deps.activeTurns.register(chatId, principal.userId);
    const cancellation = new AbortController();
    using unfolding = new DisposableStack();
    unfolding.defer(foldCancellation(cancellation, [handle.signal, signal]));
    const base = await unlessStopped(cancellation.signal, () =>
      resolveTurnBase(ctx, deps, {
        admission: membership.admission,
        signal: cancellation.signal,
        principal,
        chatId,
        kind: "impersonate",
        anchorPersonaId: membership.chat.anchorPersonaId,
        chatMetadata: membership.chat.metadata,
        trigger: humanTrigger(principal.userId, membership.activePersonaId),
        guided,
        timeZone,
      }),
    );
    if (base === null) {
      return;
    }
    const {
      claim,
      room,
      identity,
      connection,
      assembleContext,
      memoryConfig,
      memoryRecall,
      chatBehavior,
      attachedToolNames,
      macroRegistry,
      userMacroDraws,
      cardKeepLastX,
    } = base;
    // The non-persisting generation: same assemble ctx + impersonateNudge + steer a real turn builds, run
    // through the engine's generate-only path (no lock, no canon write, no bus emit). Each text delta is pushed
    // onto the bridge and yielded to the transport AS IT ARRIVES (progressive composer fill). The engine pays
    // the consent + GPU-budget belts.
    const bridge = createDeltaBridge();
    const run = deps.engine
      .generateText(
        {
          claim,
          assembleContext,
          connection,
          triggeredBy: identity.triggeredBy,
          funderUserId: identity.funderUserId,
          runAsUserId: identity.runAsUserId,
          kind: "impersonate",
          // IMP-1 layer 2a — the CHAR-NAME STOP set. An impersonate draft is the USER's line, so a `\nSeren:`
          // is the model rolling on into the seated characters' lines; cut it at the wire (ST's `getStoppingStrings`
          // group arm, script.js:3010-3029 — one stop per present member). Measured need: the voice-lock
          // nudge alone leaves 28% character bleed on the local 8B (scripts/probes/impersonate). Rides the
          // host's own custom stops; a stop-less model drops them capability-gated + loud (resolveChat).
          extraStopSequences: [...hostStopSequences(chatBehavior), ...foreignLabelStops(room.speakerCandidates.map((c) => c.name))],
          attachmentQuality: chatBehavior.attachmentQuality,
          memoryConfig,
          ...(memoryRecall !== null ? { memoryRecall } : {}),
          attachedToolNames,
          cardKeepLastX,
          ...recursePatch(membership.chat.metadata.toolRecurseLimit),
          ...prepMacroFields(macroRegistry, userMacroDraws),
          speakerCharacterId: null,
          // The unsteered impersonate voice-lock nudge, RENDERED: `{{user}}`→persona, `{{char}}`→character,
          // `{{person}}`→the picked perspective (guided-only). Threads the same macro registry a steered turn uses.
          appendUserTurn: nudgeOf(deps.assembly.resolveNudgeText, assembleContext, "impersonateNudge", {
            random: deps.prng,
            person: guided?.person,
            ...(macroRegistry !== null ? { registry: macroRegistry } : {}),
          }),
          // new-slot user shape — a draft reads the full canon as context; nothing is written.
          persist: { mode: "new-slot", role: "user" },
          signal: cancellation.signal,
        },
        (text) => bridge.push(text),
      )
      // Close the drain on completion OR failure so the consumer never hangs; a real fault re-throws below.
      .then(() => undefined)
      .finally(() => bridge.close());
    // The consumer still receives/logs the original fault below; root and handoff join its settlement.
    ctx.trackBackground(
      run.then(
        () => undefined,
        () => undefined,
      ),
      chatId,
    );
    const scrub = createViewerTextScrub(membership);
    let drained = false;
    try {
      for await (const delta of scrubbedDraft(bridge.drain(), scrub)) {
        yield { delta };
      }
      drained = true;
    } finally {
      if (!drained) {
        // The consumer walked away mid-draft (a `break`, a closed subscription, a thrown yield). Cancel the
        // generation it abandoned — nothing else will.
        cancellation.abort();
        // the fault has NOWHERE to go — this generator
        // is being finalized, so `await run` below is unreachable and the consumer that would have received a
        // throw is gone. The run is cancelled above and its settlement is logged rather than dropped silently.
        // Ends if a cancelled draft gains a surface (a bus warning) that could carry the fault instead.
        void run.catch((err: unknown) => {
          getLog(ctx.logger).debug({ chatId, err }, "chat: impersonate draft cancelled by its consumer");
        });
      }
    }
    // Surface a provider/DB fault (generateText returns cleanly on abort, so this only rethrows a real error).
    await run;
  };
}

// A draft's viewer-scrubbed deltas. The draft is never committed, so the scrubber's held tail reaches the viewer only
// through the flush at stream end.
async function* scrubbedDraft(texts: AsyncIterable<string>, scrub: HiddenSpanStreamScrubber): AsyncGenerator<string> {
  for await (const text of texts) {
    const delta = scrub.push(text);
    if (delta.length > 0) {
      yield delta;
    }
  }
  const tail = scrub.flush();
  if (tail.length > 0) {
    yield tail;
  }
}

/** An EXPLICIT `generate` speaker, TRUST-BOUNDARY resolved. It must be a PRESENT seated character of THIS
 *  chat — never trust the branded id from the wire to name any character (a bare `speakerShapeFor` silently
 *  returns an undefined shape for an unknown id, so an unvalidated foreign CharacterId would commit an
 *  assistant canon row attributed to it and leak that character's name+portrait through the message-stamped
 *  roster-avatar/name producers = attribution forgery + a cross-tenant identity read). Presence-only
 *  (`leftSeq === null`), the forceCharacterTurn sibling (see createForceCharacterTurn) — mute (`disabled`) is
 *  NOT respected here: mute governs arbitration SCHEDULING (`isArbiterEligible`) + `{{groupNotMuted}}`, not
 *  manual speaker targeting, so a member explicitly generating for a muted seat is legitimate (it does not
 *  inherit any host bypass — the host-only bypass is presence of a LEFT member, which this refuses). A
 *  non-present / unknown / foreign id is a leak-free NOT_FOUND (never reveals whether the character exists
 *  elsewhere), mirroring selectVariant's foreign-variantId refusal. An absent speaker is
 *  {@link arbitrateGenerateSpeaker}'s, never this check's. */
function requirePresentGenerateSpeaker(room: Room, chatId: ChatId, speakerCharacterId: CharacterId): void {
  const present = room.candidates.some((c) => c.ref.characterId === speakerCharacterId && c.leftSeq === null);
  if (!present) {
    throw new ChatNotFoundError(chatId);
  }
}

/** The speaker of a SPEAKERLESS `generate` ("Auto"): the room's own speaker policy ({@link arbitrate} —
 *  natural / in order / round-robin / smart with its visible natural fallback, mute respected), capped to the
 *  ONE reply a generate commits. Unlike a `send` it carries no human message, so it has no name mentions and
 *  bans the last speaker the way an AI-triggered round does ({@link banLastFor}). `null` speaker ⇒ the policy
 *  schedules nobody (`manual`, or every seat muted). A speaker the member named is the pick, with no arbitration. */
async function arbitrateGenerateSpeaker(
  ctx: ChatContext,
  deps: TurnDeps,
  args: {
    readonly named: CharacterId | null;
    readonly chatId: ChatId;
    readonly room: Room;
    readonly assembled: AssembleContext;
    readonly group: GroupConfig;
    readonly funderUserId: ConsentingHostId;
    readonly signal: AbortSignal;
  },
): Promise<{ readonly speaker: CharacterId | null; readonly aborted: boolean }> {
  if (args.named !== null) {
    return { speaker: args.named, aborted: false };
  }
  const facts = await canonFacts(ctx, args.chatId);
  const arbitration = await arbitrate(ctx, deps, {
    chatId: args.chatId,
    funderUserId: args.funderUserId,
    group: args.group,
    candidates: args.room.candidates,
    speakerCandidates: args.room.speakerCandidates,
    characterLines: args.room.characterLines,
    assembled: args.assembled,
    lastSpeaker: facts.lastSpeaker,
    banLast: banLastFor(args.group, false),
    recentRows: facts.recentRows,
    maxSpeakers: 1,
    signal: args.signal,
  });
  return { speaker: arbitration.speakers[0]?.ref.characterId ?? null, aborted: arbitration.aborted };
}

/** `generate` — a lock-free auxiliary assistant generation: runs concurrent with a locked `send`. Commits a
 *  new assistant slot for the named speaker, or for the speaker the room's own policy picks. */
function createGenerate(ctx: ChatContext, deps: TurnDeps): ChatService["generate"] {
  return async ({ principal, chatId, speakerCharacterId, guided, afterAssistant, timeZone }: GenerateParams): Promise<TurnOutcome> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const named = speakerCharacterId ?? null;
    const slot = { chatId, turnId: ctx.newChatTurnId(), kind: "generate", speakerCharacterId: null, targetMessageId: null } as const;
    // A reply generated onto a user line answers it, so a dice stamp there is the roll this reply is told about.
    const respondsToLatestUserTurn = await loadTailIsUserMessage(ctx.db, chatId);
    // ACCEPTED: a member asked for a reply, so the client's slot opens before the multi-second resolve. NO
    // `targetMessageId` (a fresh slot, nothing to ghost over) and NO speaker: the requested id is still
    // UNVALIDATED here, and an unvalidated foreign CharacterId must never ride the bus (see the refusal below);
    // `turnStarted` carries the validated speaker. The speaker resolve lives INSIDE the accepted region so its
    // NOT_FOUND closes the slot it opened.
    // Registered before the resolve, so the user's Stop reaches the connection resolve, the gather and a smart side-LLM
    // pick, not only the engine.
    using handle = deps.activeTurns.register(chatId, principal.userId);
    const base = await withAcceptedSlot(deps, slot, handle.signal, () =>
      resolveTurnBase(ctx, deps, {
        admission: membership.admission,
        signal: handle.signal,
        principal,
        chatId,
        kind: "generate",
        anchorPersonaId: membership.chat.anchorPersonaId,
        chatMetadata: membership.chat.metadata,
        trigger: humanTrigger(principal.userId, membership.activePersonaId),
        respondsToLatestUserTurn,
        guided,
        timeZone,
        ...(named === null ? {} : { admitRoom: (loaded: Room): void => requirePresentGenerateSpeaker(loaded, chatId, named) }),
      }),
    );
    if (base === null) {
      return stoppedOutcome(handle.signal);
    }
    const { room, identity, connection, assembleContext, macroRegistry, userMacroDraws } = base;
    const pick = await closeSlotOnThrow(deps, slot, () =>
      arbitrateGenerateSpeaker(ctx, deps, {
        named,
        chatId,
        room,
        assembled: assembleContext,
        group: membership.chat.metadata.group ?? DEFAULT_GROUP_CONFIG,
        funderUserId: identity.funderUserId,
        signal: handle.signal,
      }),
    );
    // The two speakerless exits close the accepted slot exactly as a send round's do (`runAiRound`).
    if (pick.aborted) {
      const reason = registryAbortReason(handle.signal);
      await deps.emit({ type: "turnAborted", chatId, turnId: slot.turnId, intent: KIND_TO_INTENT.generate, reason, automationDepth: 0 });
      return { messages: [], aborted: true, abortReason: reason };
    }
    if (pick.speaker === null) {
      await deps.emit({ type: "turnCompleted", chatId, turnId: slot.turnId, intent: KIND_TO_INTENT.generate, messageId: null });
      return { messages: [], aborted: false, abortReason: undefined };
    }
    const speaker = pick.speaker;
    const shape = speakerShapeFor(room, speaker);
    return await runOnHandle(ctx, deps, handle, {
      viewer: membership,
      prep: {
        claim: base.claim,
        acceptedTurnId: slot.turnId,
        ...sharedTurnPrepFields({ built: base, identity, connection, toolRecurseLimit: membership.chat.metadata.toolRecurseLimit }),
        kind: "generate",
        ...prepMacroFields(macroRegistry, userMacroDraws),
        speakerCharacterId: speaker,
        lockFree: true,
        // A Response fired on an ASSISTANT tail (the wand icon on the model's own last line) rides the
        // `responseNudge` trailing-user turn so the reply has something to respond to (rudderless otherwise).
        // A guided steer composes with it (the `guided` injection + this appendUserTurn are independent
        // channels, exactly like continue/impersonate). A USER-tail Response omits it — the user row is the prompt.
        // RENDERED (macro path parity): response carries no `{{person}}` today; the registry render substitutes any
        // `{{user}}/{{char}}` an edited/ST-imported response nudge holds (a safe no-op for the default string).
        ...(afterAssistant === true
          ? {
              appendUserTurn: nudgeOf(deps.assembly.resolveNudgeText, assembleContext, "responseNudge", {
                random: deps.prng,
                ...(macroRegistry !== null ? { registry: macroRegistry } : {}),
              }),
            }
          : {}),
        ...(shape !== undefined ? { shape } : {}),
      },
    });
  };
}

/** Restores an assistant slot's selected variant from its continue snapshot: undo drops the last
 *  continuation, revert re-applies it. A never-continued variant is refused `no_continuation`. */
async function restoreContinue(
  ctx: ChatContext,
  emit: TurnDeps["emit"],
  args: {
    readonly principal: Principal;
    readonly role: ParticipantRoleState;
    readonly chatId: ChatId;
    readonly messageId: MessageId;
    readonly direction: "undo" | "revert";
  },
): Promise<MessageView> {
  const { principal, role, chatId, messageId, direction } = args;
  // Chat-scoped load: a messageId from another chat matches nothing, so undo/revert can't mutate another room's canon.
  const snap = await loadContinueSnapshot(ctx.db, chatId, messageId);
  if (snap === undefined || snap.preContinueContent === null || snap.lastContinuationContent === null) {
    throw new ChatOperationError(CHAT_OP_CODES.noContinuation, `message ${messageId}: no continuation to ${direction}`);
  }
  const content = direction === "undo" ? snap.preContinueContent : snap.preContinueContent + snap.lastContinuationContent;
  const reasoning = direction === "undo" ? snap.preContinueReasoning : combineReasoning(snap.preContinueReasoning, snap.lastContinuationReasoning);
  const plan = prepareContinueRestoreForRoleData(ctx.db, {
    chatId,
    messageId,
    userId: principal.userId,
    role,
    snapshot: snap,
    restored: { content, reasoning, undoContinuation: direction === "undo" },
    now: ctx.now(),
  });
  try {
    await commitHostFencedWrite(ctx, mintClaimExempt(chatId), plan.statements);
  } catch (error) {
    if (isRetainedParentFenceViolation(error) && (await ctx.db.all(plan.selection)).length === 0) {
      await requireParticipant(ctx, principal, chatId);
      const refusal = new ChatOperationError(CHAT_OP_CODES.aborted, "the continuation changed before it could be restored");
      refusal.cause = error;
      throw refusal;
    }
    throw error;
  }
  const view = await loadMessageView(ctx.db, messageId);
  if (view === undefined) {
    throw new ChatNotFoundError(chatId);
  }
  await emit({ type: "messageCommitted", chatId, messageId: view.id, view });
  await ctx.emitChatChanged(chatId);
  return view;
}

/** `undoContinue` — revert the last continuation on a slot's variant. The restored slot is an ASSISTANT reply
 *  that may carry hidden spans, so a NON-HOST member's returned view is §3.6-stripped (the bus/list already
 *  strip; this closes the mutation-return sibling). */
function createUndoContinue(ctx: ChatContext, deps: TurnDeps): ChatService["undoContinue"] {
  return async ({ principal, chatId, messageId }: UndoContinueParams): Promise<MessageView> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const view = await restoreContinue(ctx, deps.emit, { principal, role: membership.role, chatId, messageId, direction: "undo" });
    return projectViewReturn(ctx, view, principal);
  };
}

/** `revertContinue` — re-apply the last reverted continuation. §3.6-stripped for a non-host member (same
 *  reason as `undoContinue`: the restored assistant slot may carry hidden spans). */
function createRevertContinue(ctx: ChatContext, deps: TurnDeps): ChatService["revertContinue"] {
  return async ({ principal, chatId, messageId }: RevertContinueParams): Promise<MessageView> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const view = await restoreContinue(ctx, deps.emit, { principal, role: membership.role, chatId, messageId, direction: "revert" });
    return projectViewReturn(ctx, view, principal);
  };
}

// ── pending_turns drain — the host-offline deferred-turn reclaim (Part III §5) ──

type DeferredTurnDropReason = Extract<NotificationEvent, { readonly type: "deferred-turn-dropped" }>["reason"];

/** A drain VERDICT drop — a PERMANENT refusal, so the claimed row stays deleted (never re-queued), and the
 *  reason the member is told. `ChatHostWithoutConsentError` (the frozen host is disabled or gone from the room,
 *  read at drain time) drops as `consent`: a disabled host is treated exactly like a departed one, so the turn
 *  never runs on that account even after a later re-enable. Any other `ChatNotFoundError` (the chat row, or its
 *  host participant, is gone) drops as `chat-gone`. Everything else RE-QUEUES: a transient fault (a provider
 *  outage) is "not now", not "never", so the member's owed reply waits for the next drain edge. Drains fire
 *  only at boot + host-return edges, so a re-queued row can't hot-loop. */
function drainDropReason(err: unknown): DeferredTurnDropReason | null {
  if (err instanceof ChatHostWithoutConsentError) {
    return "consent";
  }
  return err instanceof ChatNotFoundError ? "chat-gone" : null;
}

/** Reconstruct + run ONE deferred AI round from a durable `pending_turns` row — no principal, no new user
 *  line: the row's frozen initiator + host (`triggeredBy`/`runAsUserId`) identify it, and the connection is
 *  resolved from that frozen host at drain time (a room that lost its host, or a host that lost its connection, refuses here
 *  rather than at queue time). Throws (→ the drain drops or re-queues the row by class) or completes (→ the
 *  drain deletes it). Cards + assemble resolve under the row's frozen host; a mid-defer host-handoff funds the
 *  frozen host per D19. */
async function runDeferredRound(
  ctx: ChatContext,
  deps: TurnDeps,
  row: {
    readonly chatId: ChatId;
    readonly triggeredBy: UserId;
    readonly runAsUserId: UserId;
    readonly timeZone: IanaTimeZone | null;
    readonly messageId: MessageId | null;
  },
): Promise<TurnOutcome> {
  // Registered first: from here a release sees this round in flight (the file header's one-round-per-tail ruling).
  using handle = deps.activeTurns.register(row.chatId, row.triggeredBy);
  const chat = await loadChatRow(ctx.db, row.chatId);
  if (chat === undefined) {
    throw new ChatNotFoundError(row.chatId);
  }
  // Two queued sends drain in turn after the room has moved past both, so each reply reads its own send's text. A send
  // that was deleted (its id cleared by the FK) or hidden is off the wire: its turn answers no player message, so it
  // is told about no roll and never borrows a later send's.
  const answeredUserText = row.messageId === null ? null : await loadPendingUserText(ctx.db, row.chatId, row.messageId);
  const room = await loadRoom(ctx, deps, row.chatId, { anchorPersonaId: chat.anchorPersonaId, frozenHostUserId: row.runAsUserId }); // hostless/gone → chat-gone drop; frozen host disabled or left → consent drop
  // The consent read proved the row's frozen host, so the triple funds that same id with its proof attached.
  const identity = { triggeredBy: row.triggeredBy, funderUserId: room.hostUserId, runAsUserId: room.hostUserId };
  // The round runs as the frozen host, so the host's present seat is its gate. The consent read above already refused a
  // host who left (D332 settles a handoff's owed rounds before the swap), so this refuses only a leave between the two
  // reads, and refuses it as that read would: the frozen host withdrew consent. The claim is a no-op: the user line this
  // round answers claimed the room when it committed.
  const host = await deps.getMembership(row.chatId, room.hostUserId);
  if (host === null) {
    throw new ChatHostWithoutConsentError(row.chatId);
  }
  const claim = await deps.claimChat(host.admission);
  const group = chat.metadata.group ?? DEFAULT_GROUP_CONFIG;
  const prepared = await unlessStopped(handle.signal, async () => {
    const resolved = await deps.resolveConnection({ funderUserId: identity.funderUserId, signal: handle.signal });
    const assembled = await buildTurnContext(ctx, deps, {
      chatId: row.chatId,
      runAsUserId: identity.runAsUserId,
      funderUserId: identity.funderUserId,
      model: resolved.model,
      kind: "send",
      characterIds: room.characterIds,

      mutedSpeakerKeys: room.mutedSpeakerKeys,
      personaIds: room.personaIds,
      presentHumanUserIds: room.presentHumanUserIds,
      humanSeats: room.humanSeats,
      anchorPersonaId: chat.anchorPersonaId,
      // No live triggering human at drain — {{user}} binds to the chat anchor, not a presence-order human.
      trigger: { kind: "none" },
      // A deferred drain answers a human send, so it is a cascade root.
      automationDepth: 0,
      // A deferred drain is the FIRST AI response to the offline-host's committed user send (D58) —
      // it directly responds to that user message, so its queued d20 still feeds (the die wasn't lost to the defer).
      respondsToLatestUserTurn: answeredUserText !== null,
      ...(answeredUserText !== null ? { answeredUserText } : {}),
      // The Ruling-B host `{{char}}` (joined candidate names / solo single) for the rpg steeringNote render (chat owns it).
      candidateCharForHostRow: joinedCandidateName(room.speakerCandidates),
      chatMetadata: chat.metadata,
      // The zone the sender reported when the turn deferred; a row without one reads the no-viewer clock.
      timeZone: row.timeZone ?? UTC_TIME_ZONE,
      signal: handle.signal,
    });
    return { connection: resolved, built: assembled };
  });
  if (prepared === null) {
    return stoppedOutcome(handle.signal);
  }
  const { connection, built } = prepared;
  // Persistence carries the initiator plus the frozen host. Reconstitute the triple once and pass it whole.
  const base: RoundBase = {
    claim,
    ...sharedTurnPrepFields({ built, identity, connection, toolRecurseLimit: chat.metadata.toolRecurseLimit }),
    kind: "send",
    respondsToLatestUserTurn: built.respondsToLatestUserTurn,
    signal: handle.signal,
  };
  // A drain answers a human send, but nobody is live to name a speaker: it bans like an AI-chained round.
  return await runAiRound(ctx, deps, { base, chainContext: built.chainAssembleContext, group, room, signal: handle.signal, banLast: banLastFor(group, false) });
}

/** Process ONE queued row: CLAIM it atomically (the exactly-once serializer), then RUN it · DROP it on a
 *  permanent verdict (the claim already deleted it) · or RE-QUEUE it (re-insert) on a transient fault. A lost
 *  claim ("skipped") means a concurrent drain owns the row. Isolated — the fault never escapes the sweep. */
async function drainOne(
  ctx: ChatContext,
  row: { readonly id: PendingTurnId },
  run: (claimed: NonNullable<Awaited<ReturnType<typeof claimPendingTurn>>>) => Promise<void>,
): Promise<"ran" | "dropped" | "requeued" | "skipped"> {
  // Atomic claim-before-run: the `DELETE … RETURNING` is the ONLY serializer (a drained turn is not
  // lock-held), so the boot reclaim ∥ host-return overlap can't double-run or double-spend a row.
  const claimed = await claimPendingTurn(ctx.db, row.id);
  if (claimed === undefined) {
    return "skipped"; // a concurrent drain already claimed this row.
  }
  // both arms report: a permanent verdict (`drainDropReason`) notifies the member via `notifyDeferredTurnDropped`
  // and logs at info; every other error re-inserts the row and `getLog(ctx.logger).warn`s it with `err`. Ends if a
  // third fault class needs its own handling.
  try {
    await run(claimed);
    return "ran";
  } catch (err) {
    const reason = drainDropReason(err);
    if (reason !== null) {
      await notifyDeferredTurnDropped(ctx, claimed, reason);
      getLog(ctx.logger).info(
        { pendingTurnId: claimed.id, chatId: claimed.chatId, reason, dropped: true },
        "chat: deferred turn DROPPED at drain (permanent verdict)",
      );
      return "dropped";
    }
    // A transient fault (a provider outage, a wire error) → RE-QUEUE (re-insert the claimed row, same frozen
    // triple + createdAt) to retry on the next drain edge. A crash between claim and re-insert loses the row
    // (the member can resend) — cheaper than a double-run.
    await insertPendingTurn(ctx.db, {
      id: claimed.id,
      chatId: claimed.chatId,
      triggeredBy: claimed.triggeredBy,
      runAsUserId: claimed.runAsUserId,
      timeZone: claimed.timeZone,
      messageId: claimed.messageId,
      createdAt: claimed.createdAt,
    });
    getLog(ctx.logger).warn(
      { pendingTurnId: claimed.id, chatId: claimed.chatId, err, requeued: true },
      "chat: deferred turn RE-QUEUED at drain (transient fault)",
    );
    return "requeued";
  }
}

/** Notify the frozen `triggeredBy` member that their host-offline deferred reply was PERMANENTLY dropped
 *  (Part III §5) — mirrors the kick/handoff durable-inbox precedent (verbs/participants.ts). Best-effort: a
 *  cascade-gone recipient/chat can FK-fail the insert, which is logged, not fatal (the drain still consumed
 *  the row). No co-statements — the claim already deleted the row. */
async function notifyDeferredTurnDropped(
  ctx: ChatContext,
  row: { readonly chatId: ChatId; readonly triggeredBy: UserId },
  reason: DeferredTurnDropReason,
): Promise<void> {
  await ctx
    .emitNotification({
      type: "deferred-turn-dropped",
      recipientUserId: row.triggeredBy,
      chatId: row.chatId,
      reason,
    })
    .catch((err: unknown) =>
      getLog(ctx.logger).warn(
        { chatId: row.chatId, triggeredBy: row.triggeredBy, reason, err },
        "chat: deferred-turn-dropped notification emit failed (best-effort)",
      ),
    );
}

/** `drainDeferredTurns` — the boot reclaim (`{all:true}`) + host-return (`{hostUserId}`) drain of the durable
 *  `pending_turns` queue. Each row runs through the engine or is dropped on a permanent verdict (the room is
 *  gone) — both consume the row; a transient fault leaves it queued. Rows drain oldest-first + SEQUENTIALLY
 *  (each takes the per-chat lock, and a drained turn spends the host's connection like any other). */
function createDrainDeferredTurns(ctx: ChatContext, deps: TurnDeps): ChatService["drainDeferredTurns"] {
  const run = createOwedRound(ctx, deps);
  return async (scope: DrainDeferredTurnsScope): Promise<DrainReport> => {
    const rows = "all" in scope ? await loadPendingTurnsForReclaim(ctx.db) : await loadPendingTurnsForHost(ctx.db, scope.hostUserId);
    let ran = 0;
    let dropped = 0;
    for (const row of rows) {
      using custody = deps.admission.tryEnter(row.chatId);
      if (custody === null) {
        continue;
      }
      const outcome = await drainOne(ctx, row, run);
      if (outcome === "ran") {
        ran += 1;
      } else if (outcome === "dropped") {
        dropped += 1;
      }
    }
    return { ran, dropped };
  };
}

function createOwedRound(ctx: ChatContext, deps: TurnDeps): (row: NonNullable<Awaited<ReturnType<typeof claimPendingTurn>>>) => Promise<void> {
  const settlementDeps: TurnDeps = {
    ...deps,
    engine: {
      ...deps.engine,
      runTurn: async (prep): Promise<TurnOutcome> => {
        try {
          return await deps.engine.runTurn(prep);
        } catch (error) {
          // A normal round may yield a busy engine; owed handoff work must remain owed instead.
          if (error instanceof ChatOperationError && error.code === CHAT_OP_CODES.locked) {
            const refusal = new ChatOperationError(CHAT_OP_CODES.aborted, "the owed reply is still locked and must be retried");
            refusal.cause = error;
            throw refusal;
          }
          throw error;
        }
      },
    },
  };
  return async (claimed): Promise<void> => {
    const completed = await runDeferredRound(ctx, settlementDeps, claimed);
    // A reply that committed before the abort (a Stop's kept text, or the speakers who finished before it) has
    // answered the send, so the debt is settled; re-running it would generate and bill a second reply on top.
    // A Stop that kept nothing settles it too: the member does not want that reply (D332). Any other abort
    // (a stale lock, a shutdown) is not the member's call, so the debt stays owed.
    const stopped = completed.abortReason !== undefined && abortSettlesOwedReply(completed.abortReason);
    if (completed.aborted && completed.messages.length === 0 && !stopped) {
      throw new ChatOperationError(CHAT_OP_CODES.aborted, "the owed reply was aborted and must be retried");
    }
  };
}

/** What a release answers: `tail` is any unanswered user line (`replyToTail`); `everyone-wrote` is a
 *  wait-for-everyone room's leave recount, which runs only once every remaining present human has written. */
type OwedRoundRelease = "tail" | "everyone-wrote";

/** Start the round the room's user tail is owed, at most once per tail (the file header's one-round-per-tail ruling).
 *  `actorUserId` is who released it: the host's own act never defers, a member's defers while the host is dark.
 *  Null when nothing ran: the tail is answered or already owed, another release holds the claim, or the round deferred. */
async function releaseOwedRound(
  ctx: ChatContext,
  deps: TurnDeps,
  release: { readonly chatId: ChatId; readonly actorUserId: UserId; readonly timeZone: IanaTimeZone | undefined; readonly owes: OwedRoundRelease },
): Promise<TurnOutcome | null> {
  const { chatId, actorUserId, owes } = release;
  using claim = claimReply(deps.replyClaims, chatId);
  const chat = claim === null ? undefined : await loadChatRow(ctx.db, chatId);
  if (chat === undefined || (owes === "everyone-wrote" && chat.metadata.group?.waitForEveryone !== true)) {
    return null;
  }
  const room = await loadRoom(ctx, deps, chatId, { anchorPersonaId: chat.anchorPersonaId });
  const canon = await loadCanonHistory(ctx.db, chatId);
  const tail = canon.at(-1);
  if (tail?.role !== "user" || (owes === "everyone-wrote" && humansYetToWrite(room.presentHumanUserIds, canon).length > 0)) {
    return null;
  }
  // A queued reply or a turn already running answers this tail, so a second round would answer it again.
  if ((await loadPendingTurns(ctx.db, chatId)).length > 0 || deps.activeTurns.countActive(chatId) > 0) {
    return null;
  }
  const owed = { chatId, triggeredBy: owedTrigger(room, tail.authorUserId, release), runAsUserId: room.hostUserId, messageId: tail.id };
  if (await deferIfHostOffline(ctx, { ...owed, principalUserId: actorUserId, timeZone: release.timeZone })) {
    return null;
  }
  // A recount has no viewer, so it reads the no-viewer clock (the file header's clock ruling); a press reads its presser's.
  return await runDeferredRound(ctx, deps, { ...owed, timeZone: release.timeZone ?? null });
}

// A press is its presser's request; a recount runs as the last writer's send would have, or as the host's once they left.
function owedTrigger(room: Room, lastWriter: UserId | null, release: { readonly actorUserId: UserId; readonly owes: OwedRoundRelease }): UserId {
  if (release.owes === "tail") {
    return release.actorUserId;
  }
  return lastWriter !== null && room.presentHumanUserIds.includes(lastWriter) ? lastWriter : room.hostUserId;
}

async function releaseWaitingRound(ctx: ChatContext, deps: TurnDeps, chatId: ChatId, actorUserId: UserId): Promise<void> {
  using custody = deps.admission.tryEnter(chatId);
  if (custody !== null) {
    await releaseOwedRound(ctx, deps, { chatId, actorUserId, timeZone: undefined, owes: "everyone-wrote" });
  }
}

/** `replyToTail` — member-gated as `generate` is; the outcome is the started round's, empty when nothing ran. */
function createReplyToTail(ctx: ChatContext, deps: TurnDeps): ChatService["replyToTail"] {
  return async ({ principal, chatId, timeZone }: ReplyToTailParams): Promise<TurnOutcome> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const outcome = await releaseOwedRound(ctx, deps, { chatId, actorUserId: principal.userId, timeZone, owes: "tail" });
    if (outcome === null) {
      return { messages: [], aborted: false, abortReason: undefined };
    }
    return stripMessagesForViewer(outcome, membership, await reasoningHostOnlyFor(ctx, chatId, membership));
  };
}

/** The leave-side recount of a wait-for-everyone room, run in the background so the leave returns at once. A room
 *  the leave left without a consenting host has nobody to fund a reply, so its refusal is the expected end. */
export function createReleaseWaitingRound(ctx: ChatContext, deps: TurnDeps): (args: { readonly chatId: ChatId; readonly actorUserId: UserId }) => void {
  return ({ chatId, actorUserId }): void => {
    const settled = releaseWaitingRound(ctx, deps, chatId, actorUserId).catch((err: unknown) => {
      if (!(err instanceof ChatNotFoundError || err instanceof ChatHostWithoutConsentError)) {
        getLog(ctx.logger).warn({ err, chatId }, "chat: the wait-for-everyone reply after a leave failed");
      }
    });
    ctx.trackBackground(settled, chatId);
  };
}

/** The accepting room's debt runs under its already-closed transition, never a host-wide drain. */
export function createDeferredSettlement(ctx: ChatContext, deps: TurnDeps): (chatId: ChatId) => Promise<void> {
  const run = createOwedRound(ctx, deps);
  return async (chatId): Promise<void> => {
    const rows = await loadPendingTurns(ctx.db, chatId);
    for (const row of rows) {
      const outcome = await drainOne(ctx, row, run);
      if (outcome === "requeued") {
        throw new ChatOperationError(CHAT_OP_CODES.aborted, "the owed reply could not settle before host handoff; accept it again");
      }
    }
  };
}

// ── requestTurn — the NON-HUMAN turn seam ──

/**
 * `requestTurn` — run an autonomous chat turn on behalf of a NON-HUMAN initiator (an automation rule / a
 * plugin). THE WALLS, none optional:
 *   1. DEPTH (loop-prevention) — refuse a stamp DEEPER than {@link AUTOMATION_DEPTH_HARD_CAP} (the write-side
 *      belt for a non-dispatch caller; automation's dispatch already bounds its own path), and thread
 *      `initiator`/`automationDepth` onto the reply slot so the reply's events resolve their cascade depth.
 *   2. AUTHORITY (cross-tenant) — the initiator must be a PRESENT participant of the chat, else a leak-free
 *      NOT_FOUND. The funding host is resolved from the
 *      ROOM, never a caller-supplied id.
 *   3. RATE — automation's own §3 spend gate, in the arm ABOVE this; requestTurn re-implements nothing.
 *      (This wall used to name two engine belts of its own: the per-member turn/request COUNT budget, retired
 *      by the inference program §14 F11, and the D17 by-proxy owner-consent belt, retired by F13. Neither has
 *      a raiser on the tree, so neither is claimed here any more — the dispatch gate is the whole spend wall.)
 *   4. LOCK — the per-chat turn lock the engine takes for every turn, human or not: an autonomous trigger
 *      never runs beside an in-flight one.
 * Drives ONE round (no auto-mode AI→AI chain — an autonomous trigger is a single injected beat), forcing the
 * named speaker (coerced per-speaker) or arbitrating. A coded refusal (lock/depth) propagates to the caller;
 * the automation arm maps it to a typed refusal.
 */
/** The resolved substrate a `requestTurn` round runs on — produced only after WALLS 1+2 pass. */
interface RequestTurnResolved {
  /** The claim the request took, which its round's turns commit under. */
  readonly claim: RoomClaim;
  readonly chat: NonNullable<Awaited<ReturnType<typeof loadChatRow>>>;
  readonly room: Room;
  readonly connection: Resolved<"chat">;
  readonly identity: { readonly triggeredBy: UserId; readonly funderUserId: ConsentingHostId; readonly runAsUserId: ConsentingHostId };
}

/** requestTurn WALLS 1+2 + room/host/connection resolution. Throws the coded refusal on any wall breach; else
 *  returns the resolved substrate. Split out so the round-driver closure stays under the complexity bar. */
async function resolveRequestTurn(ctx: ChatContext, deps: TurnDeps, params: RequestTurnParams, signal: AbortSignal): Promise<RequestTurnResolved> {
  const admission = await requireRequestTurn(ctx, params);
  const { chatId, triggeredBy, speakerCharacterId } = params;
  const chat = await loadChatRow(ctx.db, chatId);
  if (chat === undefined) {
    throw new ChatNotFoundError(chatId);
  }
  // Resolves the FUNDING host from canon (never a caller-supplied id); hostless is unusable (leak-free).
  const room = await loadRoom(ctx, deps, chatId, { anchorPersonaId: chat.anchorPersonaId });
  // A forced speaker must hold a present seat (presence only, as `forceCharacterTurn` checks it); a speaker with
  // no seat is a leak-free NOT_FOUND here, never a claim followed by a turn voiced by someone else.
  if (speakerCharacterId !== undefined && !room.candidates.some((c) => c.ref.characterId === speakerCharacterId && c.leftSeq === null)) {
    throw new ChatNotFoundError(chatId);
  }
  // A requested turn is a generated turn and claims like one (D166): after every refusal above, so a refused
  // request never claims, and before any engine write, which retained accounting refuses on a husk.
  const claim = await deps.claimChat(admission);
  // Freeze the room's host once for funding and assembly; the responsible human remains the initiator.
  const identity = { triggeredBy, funderUserId: room.hostUserId, runAsUserId: room.hostUserId };
  const connection = await deps.resolveConnection({
    funderUserId: identity.funderUserId,
    ...(params.actor !== undefined ? { actor: params.actor } : {}),
    signal,
  });
  return { claim, chat, room, connection, identity };
}

async function requireRequestTurn(ctx: ChatContext, params: RequestTurnParams): Promise<RoomAdmission> {
  const { chatId, initiator, triggeredBy, automationDepth } = params;
  // WALL 1 (write side). `"human"` is never a requestTurn origin (it would forge a human turn); refuse it.
  if (initiator === "human") {
    throw new ChatOperationError(CHAT_OP_CODES.forbiddenOverride, `chat ${chatId}: requestTurn cannot stamp a 'human' initiator`);
  }
  if (automationDepth > AUTOMATION_DEPTH_HARD_CAP) {
    throw new ChatOperationError(
      CHAT_OP_CODES.cascadeDepthExceeded,
      `chat ${chatId}: turn depth ${automationDepth} exceeds the cascade cap ${AUTOMATION_DEPTH_HARD_CAP}`,
    );
  }
  // WALL 2 — the initiator must be a PRESENT participant (leak-free NOT_FOUND). The upstream callers additionally
  // require HOST (automation's holdsAuthority; the membrane's canWrite); this is the defense-in-depth backstop.
  if ((await loadPresentRole(ctx.db, chatId, triggeredBy)) === null) {
    throw new ChatNotFoundError(chatId);
  }
  return mintRoomAdmission(chatId);
}

/** {@link resolveRequestTurn} and the turn's context build, both under the turn's registered Stop `signal`. */
async function prepareRequestTurn(
  ctx: ChatContext,
  deps: TurnDeps,
  params: RequestTurnParams,
  signal: AbortSignal,
): Promise<RequestTurnResolved & { readonly built: BuiltTurnContext }> {
  const resolved = await resolveRequestTurn(ctx, deps, params, signal);
  const { chat, room, connection, identity } = resolved;
  const { chatId, automationDepth, guided, timeZone } = params;
  const built = await buildTurnContext(ctx, deps, {
    chatId,
    runAsUserId: identity.runAsUserId,
    funderUserId: identity.funderUserId,
    model: connection.model,
    kind: "auto",
    characterIds: room.characterIds,

    mutedSpeakerKeys: room.mutedSpeakerKeys,
    personaIds: room.personaIds,
    presentHumanUserIds: room.presentHumanUserIds,
    humanSeats: room.humanSeats,
    anchorPersonaId: chat.anchorPersonaId,
    // No live triggering human — {{user}} binds to the chat anchor, not a presence-order human.
    trigger: { kind: "none" },
    automationDepth,
    ...(guided !== undefined ? { guided } : {}),
    // The Ruling-B host `{{char}}` (joined candidate names / solo single) for the rpg steeringNote render (chat owns it).
    candidateCharForHostRow: joinedCandidateName(room.speakerCandidates),
    chatMetadata: chat.metadata,
    timeZone,
    signal,
  });
  return { ...resolved, built };
}

export function createRequestTurn(ctx: ChatContext, deps: TurnDeps): RequestTurnOp {
  return async (params: RequestTurnParams): Promise<TurnOutcome> => {
    const { chatId, initiator, automationDepth, speakerCharacterId } = params;
    using custody = deps.admission.tryEnter(chatId);
    if (custody === null) {
      await refuseClosedAdmission(deps.admission, chatId, () => requireRequestTurn(ctx, params));
    }
    // Registered before the resolve, so a Stop by the triggering human reaches the connection resolve and the gather.
    using handle = deps.activeTurns.register(chatId, params.triggeredBy);
    const prepared = await unlessStopped(handle.signal, () => prepareRequestTurn(ctx, deps, params, handle.signal));
    if (prepared === null) {
      return stoppedOutcome(handle.signal);
    }
    const { claim, chat, room, connection, identity, built } = prepared;
    // A forced speaker coerces the round to per-speaker so a narrator room still voices the named character.
    const baseGroup = chat.metadata.group ?? DEFAULT_GROUP_CONFIG;
    const group = speakerCharacterId !== undefined ? asPerSpeaker(baseGroup) : baseGroup;
    const base: RoundBase = {
      claim,
      ...sharedTurnPrepFields({ built, identity, connection, toolRecurseLimit: chat.metadata.toolRecurseLimit }),
      kind: "auto",
      // The turn origin — the engine stamps both onto the new-slot reply; `getTurnOrigin` reads them
      // back for the cascade guard. NEVER a bus-event field (the D19/D50 allowlist).
      initiator,
      automationDepth,
      respondsToLatestUserTurn: built.respondsToLatestUserTurn,
      signal: handle.signal,
    };
    return await runAiRound(ctx, deps, {
      base,
      group,
      room,
      signal: handle.signal,
      banLast: banLastFor(group, false),
      chain: false,
      ...(speakerCharacterId !== undefined ? { forcedIds: [speakerCharacterId] } : {}),
    });
  };
}

/** The turn-running verb bundle the root spreads into the full service. */
export function createTurn(ctx: ChatContext, deps: TurnDeps): TurnVerbs {
  // Built once so `send`'s post-round auto-behaviors re-enter the SAME swipe/continue bodies the
  // service exposes (one home; the follow-ups clear every belt exactly like a manual swipe/continue). Each path
  // mints its turn id once: the service verb here, a follow-up in `runAutoFollowUp`.
  const acceptedSwipe = createSwipe(ctx, deps);
  const acceptedContinue = createContinueTurn(ctx, deps);
  const swipe: ChatService["swipe"] = (params) => acceptedSwipe(params, ctx.newChatTurnId());
  const continueTurn: ChatService["continueTurn"] = (params) => acceptedContinue(params, ctx.newChatTurnId());
  return {
    send: createSend(ctx, deps, { swipe: acceptedSwipe, continueTurn: acceptedContinue }),
    commitMessage: createCommitMessage(ctx, deps),
    forceCharacterTurn: createForceCharacterTurn(ctx, deps),
    abort: createAbort(ctx, deps),
    swipe,
    continueTurn,
    impersonateStream: createImpersonateStream(ctx, deps),
    generate: createGenerate(ctx, deps),
    replyToTail: createReplyToTail(ctx, deps),
    undoContinue: createUndoContinue(ctx, deps),
    revertContinue: createRevertContinue(ctx, deps),
    drainDeferredTurns: createDrainDeferredTurns(ctx, deps),
  };
}
