// domain/chat/contract/service — the ChatService interface: the read-this-to-know-everything public
// surface. Groups: reads/lifecycle · turn-running · canon-edits · injections · variables · chat-row ·
// group/roster · invites · membership-lifecycle.
//
// Membership-scoped: every chatId verb resolves `requireParticipant`/`requireHost(principal, chatId)` —
// there is no `ownerId`. Host-only verbs resolve `requireHost`. The turn path freezes the identity triple
// (`triggeredBy`/`runAsUserId`) internally — the caller never passes them.
//
// `generateOpening` is internal (injected into `startChat`, not on this interface). `redeemInvite` is the
// one participant-insert chokepoint AND the only public human-join path — there is no standalone `join`
// verb. The two-party host handoff is modelled as two verbs (nominate + accept).

import type {
  ActionTemplatesPreview,
  AssemblyPreview,
  ChatInjectionView,
  ChatReactionsView,
  ContextFitAnswer,
  CreateInviteResult,
  EffectiveRegexView,
  GroupConfig,
  HistoryPage,
  HostTierRegexAllow,
  ImpersonateStreamDelta,
  InvitePreview,
  InviteView,
  MemberCardView,
  MemoryView,
  MessageVariantSummary,
  MessageView,
  MessageWindow,
  ReapResult,
  RegexDisplayEntry,
  RenderPolicy,
  RoomInput,
  RoomOverrides,
  RoomSendAvailability,
  ShapeTrace,
  TurnOutcome,
  UserMacroPicksView,
  VariablePicksView,
  VariantWireView,
} from "@orb/contracts/chat";
import type { ChatDocumentVisibility } from "@orb/contracts/databank";
import type { ThemeBackground } from "@orb/contracts/theme";
import type { AddCharacterToChatOp, SetGroupConfigOp, SetSeatKnobsOp } from "#src/ports/chat.ts";
import type {
  AbortParams,
  AcceptHostHandoffParams,
  AcceptInviteParams,
  ApplyProseRewriteParams,
  ArchiveChatParams,
  ChatEventBoundsParams,
  CheckSendAvailabilityParams,
  ClearReasoningParams,
  CommitMessageParams,
  CompactParams,
  ContinueTurnParams,
  CountChatsParams,
  CreateInviteParams,
  DeclineInviteParams,
  DeleteChatInjectionParams,
  DeleteChatParams,
  DeleteMessagesParams,
  DuplicateMessageParams,
  EditMessageParams,
  EditReasoningParams,
  EditToolCallParams,
  ForceCharacterTurnParams,
  ForkChatParams,
  GenerateImageParams,
  GenerateParams,
  GetChatLineageParams,
  GetChatParams,
  GetGroupConfigForChatParams,
  GetMemberCardParams,
  GetMessageWindowParams,
  GetRoomInputParams,
  GetRuntimeVariablesParams,
  GetShapeTraceParams,
  GetUserMacroPicksParams,
  GetVariablePicksParams,
  GetVariantWireParams,
  ImpersonateStreamParams,
  KickParticipantParams,
  ListChatInjectionsParams,
  ListChatsParams,
  ListDisplayScriptsParams,
  ListEffectiveRegexParams,
  ListForksParams,
  ListInvitesParams,
  ListMessagesParams,
  ListMessageVariantsParams,
  ListReactionsParams,
  MemoryViewParams,
  MoveMessageParams,
  NominateHostHandoffParams,
  PreviewActionTemplatesParams,
  PreviewAssemblyParams,
  PreviewContextFitParams,
  PreviewInviteParams,
  ReapHuskParams,
  ReapTemporaryChatsParams,
  ReattributeMessagesParams,
  ReattributePersonaParams,
  RedeemInviteParams,
  RemoveCharacterFromChatParams,
  ReplayChatEventsParams,
  ReplayLiveTurnParams,
  ReplyToTailParams,
  ResolveAuthorRenderPolicyParams,
  RestoreMemoryParams,
  RevertContinueParams,
  RevokeInviteParams,
  SaveCorrectionParams,
  SelectVariantParams,
  SelfLeaveParams,
  SendParams,
  SetCharactersCanReactParams,
  SetChatAnchorPersonaParams,
  SetChatBackgroundParams,
  SetChatDocumentVisibilityParams,
  SetChatInjectionParams,
  SetHostDisplayScriptsParams,
  SetMemberCharacterPicturesParams,
  SetMemberHistoryVisibilityParams,
  SetMemberPersonaLoreParams,
  SetMessageHiddenParams,
  SetModelPicturesParams,
  SetOfferChoicesParams,
  SetReactionsEnabledParams,
  SetRegexAllowParams,
  SetRoomOverridesParams,
  SetSeededGreetingParams,
  SetToolRecurseLimitParams,
  SetUserMacroValuesParams,
  SetVariablesParams,
  StarChatParams,
  StartChatParams,
  StrikeMemoryParams,
  SwipeParams,
  ToggleReactionParams,
  UndoContinueParams,
  UpdateTitleParams,
} from "./params.ts";
import type { CompactResult, DrainDeferredTurnsScope, DrainReport, ForkData, RedeemInviteData, StartChatData } from "./results.ts";
import type { ChatBusReplayEvent, ChatDetailData, ChatEventAttach, ChatLineageData, ChatListPageData, ChatSummaryData } from "./views.ts";

export interface ChatService {
  // ── reads / lifecycle ───────────────────────────────────────────────────────
  /** Lazy chat+roster creation with greeting/verbatim seeding + the first-turn delegate. The caller
   *  becomes the `host` participant; the founding characters join the roster. */
  readonly startChat: (params: StartChatParams) => Promise<StartChatData>;
  /** ONE KEYSET PAGE of the caller's chats (pure membership — host or member), newest activity first,
   *  optionally projected to one character's seats. Paged because a membership list grows without
   *  bound and every row costs a per-chat participant read — an unpaged read would cost every consumer
   *  a full-library scan even when it only wants a handful of rows. */
  readonly countChats: (params: CountChatsParams) => Promise<number>;
  readonly listChats: (params: ListChatsParams) => Promise<ChatListPageData>;
  /** The membership-scoped fork children of a chat. */
  readonly listForks: (params: ListForksParams) => Promise<ChatSummaryData[]>;
  /** The fork ancestry chain, membership-gated per ancestor (a fork grants no parent membership). */
  readonly getChatLineage: (params: GetChatLineageParams) => Promise<ChatLineageData>;
  /** One chat resolved (row + present roster + effective room behavior). Throws `ChatNotFoundError` when
   *  missing or the caller is not a participant (leak-free). */
  readonly getChat: (params: GetChatParams) => Promise<ChatDetailData>;
  /** The deterministic pre-send serveability verdict for THIS chat's own resolved connection (the
   *  honest-refusal gate) — "would the turn's own `resolveChat → deriveRunner → requireBackend` succeed,
   *  WITHOUT firing a turn or an API call?" Engine-agnostic; a configured hosted connection reads available
   *  (never pre-flighted). Member-gated; the composer disables SEND + the guided fire actions on `!available`. A host
   *  outside the room's consent set reads `host_unavailable`, and its connection is never read. */
  readonly checkSendAvailability: (params: CheckSendAvailabilityParams) => Promise<RoomSendAvailability>;
  /** What the room's next turn can carry beside pictures and video: the attachment types the host's chat route sends
   *  (inference's `turnRouteOf`, for the route the next send goes out on), so the composer offers only the attachments a turn sends. Member-gated like
   *  `checkSendAvailability`; a host outside the consent set, or one that cannot run a turn, offers none. */
  readonly getRoomInput: (params: GetRoomInputParams) => Promise<RoomInput>;
  /** Read ONE roster character's card, field-clamped to the room's `memberCardVisibility` (D22 — the host
   *  always sees `full`). Member-gated + roster-scoped: a non-participant OR a `characterId` not seated in
   *  THIS chat is a leak-free NOT_FOUND. Fields above the effective level are NULL server-side (never sent);
   *  surviving text fields render display macros against the chat ANCHOR persona (this is a read-only display,
   *  not an editor). */
  readonly getMemberCard: (params: GetMemberCardParams) => Promise<MemberCardView>;
  /** The assembled prompt + trace for a hypothetical turn (host/admin debug surface). */
  readonly previewAssembly: (params: PreviewAssemblyParams) => Promise<AssemblyPreview>;
  /** Every ACTION template of ONE preset, resolved against THIS chat (D8 / §7.1 — the preset editor's bound
   *  readout). `presetId` is an OVERRIDE resolved owned-or-system under the host; host-gated, nothing persists. */
  readonly previewActionTemplates: (params: PreviewActionTemplatesParams) => Promise<ActionTemplatesPreview>;
  /** The content-free SHAPE trace for the next-turn shaping of the current canon (host/admin inspector).
   *  Re-runs SHAPE on demand — no content, nothing persists. */
  readonly getShapeTrace: (params: GetShapeTraceParams) => Promise<ShapeTrace>;
  /** The per-variant WIRE RECORD — what ONE PAST generation actually sent (`previewAssembly`'s retrospective
   *  twin): the persisted `promptSnapshot` + `params` + `macroDraws`. HOST-gated for exactly the reason
   *  `previewAssembly` is (a stored prompt carries hidden spans, FULL-fidelity roster cards, and the whole
   *  assembled history). Pure read — nothing re-renders, nothing persists. */
  readonly getVariantWire: (params: GetVariantWireParams) => Promise<VariantWireView>;
  /** The present-tense context-fit budget for the current canon against the host's effective preset +
   *  capability. Member-gated; runs the SAME fit the next real turn would, so `boundaryMessageId`
   *  equals the canon boundary that turn stamps. Nothing persists — the transcript divider's live source. A room
   *  whose host has bound no chat connection answers the unbound state instead of a refusal. */
  readonly previewContextFit: (params: PreviewContextFitParams) => Promise<ContextFitAnswer>;
  /** Paged canon read — each slot joined to its selected variant + the page's macro name producer. */
  readonly listMessages: (params: ListMessagesParams) => Promise<HistoryPage>;
  readonly getMessageWindow: (params: GetMessageWindowParams) => Promise<MessageWindow>;
  /** The full sibling-variant set for one slot — `{variantId, idx}[]` ordered by idx, no content. */
  readonly listMessageVariants: (params: ListMessageVariantsParams) => Promise<MessageVariantSummary[]>;
  /** The policy content stamped with one character id renders at: that character's present seat, else the room's
   *  narrator policy when the room's canon proves the id a narrator author. Member-gated; `undefined` otherwise. */
  readonly resolveAuthorRenderPolicy: (params: ResolveAuthorRenderPolicyParams) => Promise<RenderPolicy | undefined>;
  /** The turn in flight, from generation start through `throughSeq`, for a device attaching with no cursor. */
  readonly replayLiveTurn: (params: ReplayLiveTurnParams) => Promise<ChatBusReplayEvent[]>;
  /** Resume the durable chat-bus log from a cursor (the chat room's SSE reconnect replay). */
  readonly replayChatEvents: (params: ReplayChatEventsParams) => Promise<ChatBusReplayEvent[]>;
  /** The durable bus-log cursor bounds + the caller's own D16 canon read floor — also the SSE attach /
   *  per-yield membership gate (the ONE member-scoped read the subscription performs). The floor rides on
   *  this probe so the live fan-out applies the SAME `isBelowHistoryFloor` verdict the durable replay does,
   *  without re-reading the participant row per yield. */
  readonly chatEventBounds: (params: ChatEventBoundsParams) => Promise<ChatEventAttach>;

  // ── turn-running ──────────────────────────────────────────────────────────────
  /** Persist a user message (SEND-regex applied) then run the AI turn (arbitration → per-speaker/narrator). */
  readonly send: (params: SendParams) => Promise<TurnOutcome>;
  /** "Simple Send" (D56): commit a user message WITHOUT firing the AI turn — same trust boundaries + first-
   *  user-turn greeting freeze + rpg user-commit as `send`, but no arbitration/round/defer. Returns the row. */
  readonly commitMessage: (params: CommitMessageParams) => Promise<TurnOutcome>;
  /** Append a fresh variant to an assistant slot (reroll; slot attribution unchanged). */
  readonly swipe: (params: SwipeParams) => Promise<TurnOutcome>;
  /** STREAM the user's next line (active persona's voice) into the composer as it generates — yields text
   *  deltas the client accumulates and fills the composer with progressively. Persists NOTHING (the user
   *  reviews the drafted line and commits it with a normal send). Replaced the persisting `impersonate` turn
   *  (a persisted user turn flashed-and-vanished on the post-commit refetch race) and its one-shot draft
   *  predecessor (the text plopped in all at once after the wait). Aborting keeps the partial text. */
  readonly impersonateStream: (params: ImpersonateStreamParams) => AsyncIterable<ImpersonateStreamDelta>;
  /** A lock-free auxiliary generation (runs concurrent with a locked send; active-turns Set). */
  readonly generate: (params: GenerateParams) => Promise<TurnOutcome>;
  /** Start the round the room's unanswered user tail is owed, at most once per tail, and only by a present member: the
   *  line under the composer's reply action. A tail with nothing owed, a reply already running or queued, is a no-op. */
  readonly replyToTail: (params: ReplyToTailParams) => Promise<TurnOutcome>;
  /** Extend the tail assistant message in place (continue snapshot per-variant). */
  readonly continueTurn: (params: ContinueTurnParams) => Promise<TurnOutcome>;
  /** Revert the last continuation on a variant (restores `preContinue*`). */
  readonly undoContinue: (params: UndoContinueParams) => Promise<MessageView>;
  /** Re-apply the last reverted continuation (the redo twin). */
  readonly revertContinue: (params: RevertContinueParams) => Promise<MessageView>;
  /** Force a specific roster character to speak next (host-only). */
  readonly forceCharacterTurn: (params: ForceCharacterTurnParams) => Promise<TurnOutcome>;
  /** The manual compaction lever (produces the portable D25 checkpoint). */
  readonly compact: (params: CompactParams) => Promise<CompactResult>;
  /** Cancel an in-flight turn (lock-free; turn-owner only — rollback-theft defense). */
  readonly abort: (params: AbortParams) => Promise<void>;
  /** Drain the durable `pending_turns` queue (Part III §5): reconstruct + run each host-offline DEFERRED AI
   *  response through the engine (which re-validates consent/budget in-lock), or DROP it on a re-validation
   *  refusal. System-triggered (no principal): the boot reclaim (`{all:true}`) + the host-return drain
   *  (`{hostUserId}`). The durable row is consumed either way. */
  readonly drainDeferredTurns: (scope: DrainDeferredTurnsScope) => Promise<DrainReport>;
  /** Generate image(s) via the injected imagery op + persist one caller-authored message with `asset:`
   *  refs. Returns the committed message view. */
  readonly generateImage: (params: GenerateImageParams) => Promise<MessageView>;

  // ── canon edits ───────────────────────────────────────────────────────────────
  /** Flip `selectedVariantId` to a sibling swipe (pointer move, zero copy). */
  readonly selectVariant: (params: SelectVariantParams) => Promise<MessageView>;
  /** Edit the selected variant's content (author-or-host; self-label purify, then the `runOnEdit`
   *  host-tier regex re-applies before persist — assistant slot ⇒ AI_OUTPUT, user slot ⇒ USER_INPUT). */
  readonly editMessage: (params: EditMessageParams) => Promise<MessageView>;
  /** Step a seeded greeting onto another of its card's alternates (HOST-only, and only inside the
   *  pre-first-user-turn malleability window — after the freeze it refuses `greeting_frozen`). The bytes come
   *  from the CARD, resolved by index; the caller never supplies content. */
  readonly setSeededGreeting: (params: SetSeededGreetingParams) => Promise<MessageView>;
  /** Land an automation prose audit's CONFIRMED rewrite as a NEW VARIANT of the audited slot (HOST-only,
   *  variant-pinned + content-hashed — a swipe or an edit since the audit refuses `rewrite_superseded` /
   *  `rewrite_stale` and writes nothing). The audited variant survives as a swipe: that IS the revert. */
  readonly applyProseRewrite: (params: ApplyProseRewriteParams) => Promise<MessageView>;
  /** Toggle `excludedFromPrompt` (held out of assembly; the row survives). */
  readonly setMessageHidden: (params: SetMessageHiddenParams) => Promise<MessageView>;
  readonly editToolCall: (params: EditToolCallParams) => Promise<MessageView>;
  /** Delete a set of slots (author-or-host; cascades variants). */
  readonly deleteMessages: (params: DeleteMessagesParams) => Promise<void>;
  readonly editReasoning: (params: EditReasoningParams) => Promise<MessageView>;
  readonly clearReasoning: (params: ClearReasoningParams) => Promise<MessageView>;
  /** Reorder a slot to a new seq (re-stamps canon order). */
  readonly moveMessage: (params: MoveMessageParams) => Promise<void>;
  /** Copy a slot + its selected variant to a new tail slot. */
  readonly duplicateMessage: (params: DuplicateMessageParams) => Promise<MessageView>;
  /** Deep copy the chat into a new membership-scoped chat (`parentChatId` lineage). */
  readonly forkChat: (params: ForkChatParams) => Promise<ForkData>;

  // ── injections ────────────────────────────────────────────────────────────────
  /** Upsert a persisted positional injection (the `ChatInjection` wire shape). */
  readonly setChatInjection: (params: SetChatInjectionParams) => Promise<ChatInjectionView>;
  /** Keep a player's correction as a chat injection at the Add placement; the same text again returns the kept row. */
  readonly saveCorrection: (params: SaveCorrectionParams) => Promise<ChatInjectionView>;
  readonly listChatInjections: (params: ListChatInjectionsParams) => Promise<ChatInjectionView[]>;
  readonly deleteChatInjection: (params: DeleteChatInjectionParams) => Promise<void>;

  // ── story memory ──────────────────────────────────────────────────────────────
  /** The room's remembered items in plain parts, with the host's strikes. Member-gated and floor-clamped. */
  readonly memoryView: (params: MemoryViewParams) => Promise<MemoryView>;
  /** Strike one remembered item from every later prompt (host-only; `memory_item_stale` when it changed since read). */
  readonly strikeMemory: (params: StrikeMemoryParams) => Promise<void>;
  /** Remove one strike, so the item is recalled again (host-only; idempotent). */
  readonly restoreMemory: (params: RestoreMemoryParams) => Promise<void>;

  // ── variables ─────────────────────────────────────────────────────────────────
  readonly setVariables: (params: SetVariablesParams) => Promise<void>;
  /** The per-chat user-macro INPUT picks flush (WAVE MU) — `chats.user_macro_values`. Member-gated. */
  readonly setUserMacroValues: (params: SetUserMacroValuesParams) => Promise<void>;
  /** The picks pane read — the pickable user-macro declarations + the persisted picks. Member-gated. */
  readonly getUserMacroPicks: (params: GetUserMacroPicksParams) => Promise<UserMacroPicksView>;
  /** The picks pane's ChoiceBlock read — the declared variables + the persisted picks. Member-gated. */
  readonly getVariablePicks: (params: GetVariablePicksParams) => Promise<VariablePicksView>;
  /** The room's RUNTIME variable fold (the vars plane a `set_variable` arm / a `{{setvar}}` turn / the
   *  needle's gated score write all land in). Member-gated — the ONE transport-facing read of the plane
   *  (S5 §4; B9's clock widget consumes it; the plugin membrane's `getVariables` reads the same column
   *  through its own admission). Invalidation rides the existing turn-commit/swipe chat-bus events. */
  readonly getRuntimeVariables: (params: GetRuntimeVariablesParams) => Promise<Record<string, string>>;

  // ── reactions (B6/MR0 — class-2-CONCURRENT canon: attributed, no turn slot, no chat lock) ─────────────
  /** Toggle ONE emoji on ONE variant as the caller's own participant seat. Member-gated (the membership
   *  floor — reactions are room-public canon, not a host surface) and floor-clamped: a variant that is not
   *  in this chat, or is below the caller's D16 read floor, is a leak-free NOT_FOUND. Idempotent in BOTH
   *  directions by the partial UNIQUEs — a repeat add and a repeat remove each write nothing and emit
   *  nothing. B7: an optional segment CLAIM targets one canon span (server-validated, `invalid_segment` on
   *  a race); the room's resolved `reactionsEnabled` posture OFF refuses coded (`reactions_disabled`).
   *  Returns the resulting state for THIS seat (`true` = the reaction now exists), so a client can settle
   *  its own control without waiting for the bus. */
  readonly toggleReaction: (params: ToggleReactionParams) => Promise<boolean>;
  /** The room's grouped reaction window (member-gated, floor-clamped) — one bounded read the client indexes
   *  by `variantId`, so swiping a row re-targets data it already holds. B7: the view carries the room's
   *  RESOLVED `reactionsEnabled` verdict (OFF ⇒ `{enabled:false, groups:[]}` — the one wire every reaction
   *  surface consumes, so the pills and the picker doors vanish for every member off one read). */
  readonly listReactions: (params: ListReactionsParams) => Promise<ChatReactionsView>;

  // ── chat-row ──────────────────────────────────────────────────────────────────
  /** Delete the chat (host-only; cascades messages/roster/invites/etc.). */
  readonly delete: (params: DeleteChatParams) => Promise<void>;
  /** Sweep the caller's expired temporary chats AND expired husks (the TTL belt — R0 §4.6). */
  readonly reapTemporaryChats: (params: ReapTemporaryChatsParams) => Promise<ReapResult>;
  /** Drop ONE unclaimed room on nav-away (host-only; R0 §4.6). A no-op unless the server still sees
   *  `chats.started_at IS NULL` — the client's husk verdict is a request, never a fact. Emits `chatDeleted`
   *  so the creating device, which may still have the room open, returns to landing. */
  readonly reapHusk: (params: ReapHuskParams) => Promise<void>;
  readonly updateTitle: (params: UpdateTitleParams) => Promise<void>;
  readonly star: (params: StarChatParams) => Promise<void>;
  readonly archive: (params: ArchiveChatParams) => Promise<void>;
  /** Manual/host re-pin of the anchor persona, host-only — mid-chat change of `chats.anchorPersonaId`.
   *  `null` clears it. The target persona (non-null) must be owned by a present human participant. */
  readonly setChatAnchorPersona: (params: SetChatAnchorPersonaParams) => Promise<void>;
  /** Re-stamp the `characterId` attribution of a set of slots (host-only; self-heal hash-diff). */
  readonly reattributeMessages: (params: ReattributeMessagesParams) => Promise<void>;
  /** Re-stamp the authoring `personaId` of a set of user slots (author-or-host per row; the target
   *  persona must be owned by each row's author). */
  readonly reattributePersona: (params: ReattributePersonaParams) => Promise<void>;

  // ── group / roster ──────────────────────────────────────────────────────────────
  /** Host-only write of the `chatMetadata.group` sub-blob (parsed → fully-defaulted). */
  readonly setGroupConfig: SetGroupConfigOp;
  /** Add a character to the roster (host-only; the one character participant-insert chokepoint). */
  readonly addCharacterToChat: AddCharacterToChatOp;
  /** Remove a character seat from the roster (host-only) — the symmetric drop for `addCharacterToChat`.
   *  leftSeq-stamps the present character seat; an absent/already-left character is an idempotent no-op. Has
   *  a tRPC row today; the scene prune (parked, D58) is a future INJECTED
   *  consumer of this same verb, not a caller that exists yet. */
  readonly removeCharacterFromChat: (params: RemoveCharacterFromChatParams) => Promise<void>;

  /** Host-only write of the four-field `chatMetadata.roomOverrides` allowlist. */
  readonly setRoomOverrides: (params: SetRoomOverridesParams) => Promise<RoomOverrides>;
  /** Host-only write of the per-document databank retrieval-visibility override (D85 — the membership-widened
   *  chat scope's governance knob; `chatMetadata.databankVisibility`). Set-semantics: `hidden` replaces the
   *  whole excluded-document set. Returns the stored value. */
  readonly setChatDocumentVisibility: (params: SetChatDocumentVisibilityParams) => Promise<ChatDocumentVisibility>;
  /** Host-only write of the per-chat carried BACKGROUND source (BG-C — `chatMetadata.background`). Replaces
   *  the whole blob (`kind:"none"` clears it). Returns the stored value. Applied client-side at the app-root
   *  background layer in a true-solo room; INERT for every viewer in any other composition. */
  readonly setChatBackground: (params: SetChatBackgroundParams) => Promise<ThemeBackground>;
  /** D121-E display-tier room OPTION — host-only. Returns the stored value. */
  readonly setHostDisplayScripts: (params: SetHostDisplayScriptsParams) => Promise<boolean>;

  /** Host-only write of ONE of the room's regex levers (the master, or one tier's allow). Returns
   *  the stored post-write allow. Governs PROMPT CONTENT (which scripts the shared assembly runs), so host
   *  authority, and it emits `chatUpdated` like every other `chatMetadata` write. */
  readonly setRegexAllow: (params: SetRegexAllowParams) => Promise<HostTierRegexAllow>;
  /** The room's effective regex, in run order, grouped by tier, with what is switched off still
   *  LISTED. HOST-ONLY under D19: the union resolves under the host's frozen `runAsUserId`, so the tiers
   *  above the room's own are the host's LIBRARY and a member has no parameter on them. A member reads the
   *  room's own tier through `regex.listForChat` (member-gated, room-public) instead. */
  readonly listEffectiveRegex: (params: ListEffectiveRegexParams) => Promise<EffectiveRegexView>;
  /** The display-pass set ONE viewer's transcript renders through, in order, each with where it comes from: the
   *  room's resolved tiers (for the host, or for a member when the host opted the room in), then the viewer's
   *  own globals. Member-gated; `chatId: null` reads the viewer's own globals alone. */
  readonly listDisplayScripts: (params: ListDisplayScriptsParams) => Promise<RegexDisplayEntry[]>;

  /** B1 — the per-room offer-choices posture (`chatMetadata.offerChoices`), host-only. Returns the stored
   *  value. Unlike its display-scripts neighbour this one reaches the PROMPT: on, the turn teaches the model
   *  the standing `:::choices` fence. */
  readonly setOfferChoices: (params: SetOfferChoicesParams) => Promise<boolean>;

  /** B7 — the per-room "characters can react" posture (`chatMetadata.charactersCanReact`), host-only.
   *  Returns the stored value. The `setOfferChoices` twin: with it resolving ON (and the reaction plane
   *  on), the room's turns attach the `react` tool. Opt-in at both tiers — the default is OFF. */
  readonly setCharactersCanReact: (params: SetCharactersCanReactParams) => Promise<boolean>;

  /** B7 — the per-room reaction-plane MASTER posture (`chatMetadata.reactionsEnabled`), host-only.
   *  Returns the stored value. Resolved OFF is enforced at the verbs (`toggleReaction` refuses,
   *  `listReactions` answers empty-with-verdict, the react tool refuses), never merely hidden. */
  readonly setReactionsEnabled: (params: SetReactionsEnabledParams) => Promise<boolean>;

  /** Host-only room switch for members' persona-attached lore (`chatMetadata.memberPersonaLore`). Returns the stored value. */
  readonly setMemberPersonaLore: (params: SetMemberPersonaLoreParams) => Promise<boolean>;

  /** Host-only room switch for members' pictures of the seated characters (`chatMetadata.memberCharacterPictures`).
   *  Returns the stored value. Off is enforced at chat's `resolveRoomRunAs`, never merely hidden. */
  readonly setMemberCharacterPictures: (params: SetMemberCharacterPicturesParams) => Promise<boolean>;

  /** Host-only room toggle for the model's image tool (`chatMetadata.modelPictures`). Returns the stored value. Off
   *  is enforced at the turn's attach: no turn offers the tool, so the model cannot call it. */
  readonly setModelPictures: (params: SetModelPicturesParams) => Promise<boolean>;

  /** Host-only write of the per-chat tool-call recursion cap (`chatMetadata.toolRecurseLimit`, 1..20).
   *  Returns the stored value. */
  readonly setToolRecurseLimit: (params: SetToolRecurseLimitParams) => Promise<number>;

  readonly getGroupConfigForChat: (params: GetGroupConfigForChatParams) => Promise<GroupConfig>;

  /** The ONE AI-seat knob write (host-only; D80) — participantId-keyed, kind-blind. Patches a PRESENT
   *  AI-driven seat's (`character` today; `agent` grafts back on per docs/work/0048) `talkativeness`/`disabled` (both
   *  optional; empty patch = no-op returning the current view). Replaces the retired per-kind forking
   *  (`setParticipantDisabled`/`setParticipantTalkativeness`/`setAgentSeatDisabled`) — one home, so no arm can
   *  be skipped again when the agent kind returns. A muted/tuned seat stays seated; cards/WI still contribute. */
  readonly setSeatKnobs: SetSeatKnobsOp;

  // ── invites (the one participant-insert chokepoint) ──────────
  /** Mint a share-link / targeted invite (host-only). Returns the persisted `InviteView` + the raw token
   *  once for the `/join/:token` link (stored hashed; never raw again). */
  readonly createInvite: (params: CreateInviteParams) => Promise<CreateInviteResult>;
  /** Preview-then-confirm read (carries the raw token): room name / host handle / member count / mode
   *  label only — no roster identities, no history. */
  readonly previewInvite: (params: PreviewInviteParams) => Promise<InvitePreview>;
  /** Redeem an invite — the participant-insert chokepoint (atomic; `role` server-forced `member`, `joinSeq`
   *  stamped). The only public human-join path. */
  readonly redeemInvite: (params: RedeemInviteParams) => Promise<RedeemInviteData>;
  /** Accept a targeted invite by id — the token-free in-app join (self-authorizing: bound to
   *  `invitedUserId`). A share-link / foreign / invalid / spent invite is a leak-free NOT_FOUND. */
  readonly acceptInvite: (params: AcceptInviteParams) => Promise<RedeemInviteData>;
  /** Revoke an outstanding invite (host-only; status → `revoked`). */
  readonly revokeInvite: (params: RevokeInviteParams) => Promise<void>;
  /** Every invite for the chat as `InviteView`s (`remainingUses` computed; tokens never re-derivable).
   *  Host-only, newest-first. */
  readonly listInvites: (params: ListInvitesParams) => Promise<readonly InviteView[]>;
  /** Decline a targeted invite the caller was notified about (status → `declined`). */
  readonly declineInvite: (params: DeclineInviteParams) => Promise<void>;

  // ── membership lifecycle (host-gated where authority applies) ─────────────────────────────
  /** Remove a member (host-only; sets `leftSeq` + SSE teardown in the kick tx + notifies the removed user). */
  readonly kick: (params: KickParticipantParams) => Promise<void>;
  /** Set a present HUMAN member's D16 join-history policy (host-only) — the ONE write path for
   *  `chat_participants.joinHistoryVisibility`, the column `substrate/auth::resolveHistoryFloorSeq` turns
   *  into the reader floor every history read/replay/live-stream/fork already enforces. `full` (the column
   *  default) = the whole room canon; `from-join` = only from the member's own `joinSeq` inclusive. Keyed by
   *  `userId`: a character seat has no reader floor and carries a NULL userId, so it cannot be targeted.
   *  Idempotent (re-setting the current value skips the UPDATE); never moves the target's `joinSeq`. */
  readonly setMemberHistoryVisibility: (params: SetMemberHistoryVisibilityParams) => Promise<void>;
  /** Leave your own membership (authored rows retained, persona drops; a sole-host self-leave archives). */
  readonly selfLeave: (params: SelfLeaveParams) => Promise<void>;
  /** Two-party host handoff, step 1 — nominate a member as the new host (host-only; notifies the nominee). */
  readonly nominateHostHandoff: (params: NominateHostHandoffParams) => Promise<void>;
  /** Two-party host handoff, step 2 — the nominee accepts (self-action) → atomic role swap. */
  readonly acceptHostHandoff: (params: AcceptHostHandoffParams) => Promise<void>;
}
