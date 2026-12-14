// domain/chat/contract/errors — the typed chat domain errors.
//   • ChatNotFoundError — the chat is missing OR the caller is not a participant (the two collapse into one
//     answer — no foreign-existence leak; `requireParticipant` failure is NOT_FOUND,
//     never a "you're not the host of <that real chat>" leak). Extends the kit `DomainNotFoundError` so the
//     transport maps it to NOT_FOUND uniformly while callers/tests discriminate the entity.
//   • ChatOperationError — a coded operational failure (the `code` discriminates). The reason strings live
//     ONCE in `CHAT_OP_CODES` (no inline re-spell, §7.5). Extends the kit `DomainOperationError` (BAD_REQUEST).
//
// `requireParticipant` (membership) → ChatNotFoundError (leak-free). `requireHost` (you ARE a member but not
// the host) → ChatOperationError("not_host") — the existence is already known to a member, so this is an
// authority refusal, not a leak. (Authoritative auth surface: docs/law/Spine-Identity-and-Auth.md.)

import type { PromptTransformResult } from "@orb/contracts/chat";
import {
  CHAT_NOT_HOST_OP_CODE,
  EMPTY_GENERATION_OP_CODE,
  MEMBER_CHARACTER_PICTURES_OFF_OP_CODE,
  MEMORY_ITEM_STALE_OP_CODE,
  MESSAGE_MACRO_BUDGET_OP_CODE,
  MESSAGE_TOO_LONG_OP_CODE,
  PROMPT_TRANSFORM_ABORTED_OP_CODE,
  PROMPT_TRANSFORM_REFUSAL_DETAIL_KEYS,
  promptTransformRefusalSentence,
  TURN_ABORTED_OP_CODE,
  TURN_HOST_UNAVAILABLE_OP_CODE,
  TURN_LOCKED_OP_CODE,
  TURN_ROOM_CLOSING_OP_CODE,
  USER_MACRO_UNKNOWN_PICK_OP_CODE,
} from "@orb/contracts/chat";
import { BACKGROUND_UNAVAILABLE_OP_CODE } from "@orb/contracts/theme";
import type { DomainOperationDetail } from "@orb/kit/errors";
import { DomainNotFoundError, DomainOperationError } from "@orb/kit/errors";
import type { ChatId, UserId } from "@orb/kit/ids";

export class ChatNotFoundError extends DomainNotFoundError {
  public readonly chatId: ChatId;
  constructor(chatId: ChatId) {
    super({ kind: "chat", id: chatId });
    this.chatId = chatId;
    this.name = this.constructor.name;
  }
}

/** The room's turn host (the frozen one for an owed turn) is outside its consent set: disabled, or no longer
 *  present. A turn refuses exactly as for a hostless room (NOT_FOUND) until the admission wrapper re-checks the
 *  caller's seat and, for a present member only, re-throws it as `hostUnavailable`. A drained owed turn drops with
 *  the `consent` reason instead of `chat-gone`, since the room itself still stands. */
export class ChatHostWithoutConsentError extends ChatNotFoundError {}

/** The `DomainOperationError.code` discriminators chat verbs throw. ONE home for the strings (§7.5). */
export const CHAT_OP_CODES = {
  toolCallChanged: "tool_call_changed",
  promptExceedsWindow: "prompt_exceeds_window",
  /** A host-only verb (roster mutation, group-config, room-overrides, force-character, kick, delete-chat,
   *  invites, handoff, anchor-reassignment, memberCardVisibility) called by a non-host member. */
  notHost: CHAT_NOT_HOST_OP_CODE,
  /** An edit/delete-a-slot verb (`author-or-host`) called by a member who is neither the slot's
   *  `authorUserId` nor the room host — a known-existence authority refusal (the caller IS a member). */
  notAuthor: "not_author",
  /** A non-host's `editMessage` over a stored body with a hidden span. They edit the stripped view, so saving it
   *  would erase bytes they cannot read. The refusal names no hidden byte. */
  hiddenSpanEdit: "hidden_span_edit",
  /** An abort called by a member who does not own the in-flight turn (`turn-owner` — the
   *  rollback-theft defense; a host aborting a member's turn is refused). */
  notTurnOwner: "not_turn_owner",
  /** The nominee accepted a host handoff whose nominating host is no longer a present, enabled host: the offer was
   *  theirs, so it lapses with them. Thrown only to a present member, who already reads the roster: the nominee, or a
   *  member who accepts in a room whose host left, since that leave cleared the nomination. */
  handoffHostGone: "handoff_host_gone",
  /** The host kicked their own seat. A host departs only through `selfLeave`, which archives the room and clears a
   *  nomination in one batch; a kick would leave the room hostless, unarchived and still nominated. */
  kickSelf: "kick_self",
  /** `reattributePersona` targeted a non-USER slot (assistant/system) — only a user message carries an
   *  authoring persona (the `{{user}}` subject). A coded validation refusal on a KNOWN membership (the caller
   *  cleared the per-row author-or-host gate), never a NOT_FOUND collapse. */
  notUserMessage: "not_user_message",
  /** `reattributeMessages` targeted a slot that is not an ordinary assistant reply (`isReattributableReply`).
   *  Host-only surface (the caller already sees the canon), so a coded refusal leaks nothing. */
  notReattributableMessage: "not_reattributable_message",
  /** A verb's target persona is NOT owned by the required party. `reattributePersona`: not owned by the
   *  targeted row's AUTHOR (a line may only be attributed to a persona its author owns, never the acting
   *  host's own persona; a persona has ONE owner, so a bulk set that mixes authors can never all pass).
   *  `setChatAnchorPersona`: not owned by any PRESENT human participant of the room (the Anchor may only
   *  pin to a persona actually present in the chat — never a foreign id probed in). Leak-free coded refusal. */
  notPersonaOwner: "not_persona_owner",
  /** A roster mutation targeted a participant that is not a PRESENT member of the chat (missing or already
   *  left). Host-only surfaces (the caller already sees the roster), so a coded refusal leaks nothing —
   *  unlike `requireParticipant` failures, which stay a leak-free `ChatNotFoundError`. */
  participantNotFound: "participant_not_found",
  /** A turn was requested while the per-chat turn lock is held (a turn is already in flight). Derived from
   *  the contract wire home (the `aborted` precedent below) — the client keys on the same literal
   *  (`data.reason`) to say WHICH refusal this is instead of a generic "couldn't swipe". */
  locked: TURN_LOCKED_OP_CODE,
  /** An admitted verb met its room held closed for removal (a husk reap's or the temporary-chat sweep's delete). Thrown only after the
   *  caller's own room gate, so a stranger still reads the leak-free not found. Derived from the contract home. */
  roomClosing: TURN_ROOM_CLOSING_OP_CODE,
  /** An admitted verb met a room whose host is outside its consent set (`ChatHostWithoutConsentError`), and the
   *  caller holds a present seat there, so the reason leaks nothing a member cannot already read from the dropped
   *  owed-turn notice. Every other caller keeps the not found. Derived from the contract home. */
  hostUnavailable: TURN_HOST_UNAVAILABLE_OP_CODE,
  /** A member asked for a picture or prompt preview of a seated character while the host's member-pictures switch
   *  is off. Thrown only after the room and seat checks, so it names nothing a member cannot read on the room detail.
   *  Derived from the contract home. */
  memberCharacterPicturesOff: MEMBER_CHARACTER_PICTURES_OFF_OP_CODE,
  /** `undoContinue`/`revertContinue` on a variant that was never continued (the `preContinue*`/
   *  `lastContinuation*` snapshot columns are empty — D26; nothing to restore). */
  noContinuation: "no_continuation",
  /** A `swipe` with a `rewrite` steer that carries neither text nor a picked toggle. The request would end on the
   *  reply being rewritten, which the model reads as a prefill to continue, not as a reply to revise. */
  emptyRewriteSteer: "empty_rewrite_steer",
  /** A turn aborted (user-cancelled / stale / error) — the lifecycle refusal surfaced to the caller. Derived
   *  from the contract wire home so the client can key on the same literal (`data.reason`) without a re-spell. */
  aborted: TURN_ABORTED_OP_CODE,
  /** A room-override write targeted a field outside the four-field host allowlist, or a `forbidRoomOverride`
   *  field — default-deny. */
  forbiddenOverride: "forbidden_override",
  /** `setChatBackground` was given a `kind:"external"` URL that could not be materialized into an owned image
   *  asset (unreachable / not an image / too large). A validation refusal (BAD_REQUEST); the
   *  message carries the honest reason (`backgroundMaterializeMessage`), never the URL or any internal detail. */
  backgroundUnavailable: BACKGROUND_UNAVAILABLE_OP_CODE,
  /** `requestTurn` was asked to stamp a reply DEEPER than `AUTOMATION_DEPTH_HARD_CAP`.
   *  The WRITE-side belt for the runaway-cascade guard: automation's dispatch gate already refuses an event at
   *  depth ≥ cap, so this bites only a mis-behaving non-dispatch caller (the plugin membrane) — fail-closed. */
  cascadeDepthExceeded: "cascade_depth_exceeded",
  /** `send` was given an `attachmentAssetIds` id the actor does not OWN (a foreign / gone asset). The
   *  caller IS a present member (the send gate passed), so this is a coded validation refusal, not a
   *  NOT_FOUND collapse — and it leaks nothing about another owner's asset (per-user D21 scope). */
  attachmentNotOwned: "attachment_not_owned",
  /** A user message's final body shows more pictures than one message may carry, counting attachments and
   *  refs typed into the text together. Refused before the row commits. */
  tooManyPictures: "too_many_pictures",
  /** `setGroupConfig` tried to flip a GAME chat OFF narrator+merged (to `per-speaker`) while an AGENT holds the
   *  GM seat (D60 AP4a — the F5 SEAL). narrator+merged keeps the GM tool loop on
   *  the narrator turn; `per-speaker` would let a player-CHARACTER turn carry GM-authority tools at an agent-GM
   *  table (the config-coupled invariant made STRUCTURAL). The honest path is unseat-then-flip (assign the GM
   *  seat back to the AI narrator first). Host-only surface (the caller already sees the seat), so a coded
   *  refusal leaks nothing. The seat KIND is read via the injected `ctx.rpg.resolveGmSeatHolderKind` op — chat
   *  never reads rpg tables. Domain-private (no client surface renders it yet). */
  agentGmSeatConfigLocked: "agent_gm_seat_config_locked",
  /** Managed / manual compaction ran the marker generation over a NON-empty span but the model returned EMPTY
   *  text — a real failure, not a benign no-op. The existing marker + coverage stamp are left untouched (never a
   *  blank marker). The engine hook maps this to a `compaction_failed` warning; the manual `compact` verb
   *  propagates it. Host/internal surface only (no membership leak — a chat the caller can compact). */
  compactionEmpty: "compaction_empty",
  /** A turn's generation completed but produced NO prose (zero non-whitespace content) — a tool-only completion
   *  on a prose-silencing wire, a filtered/empty provider answer. A reply nobody can read is a FAILURE, not a
   *  reply: the engine writes nothing (no variant, no stats delta, no selection flip), so a swipe leaves the
   *  slot's PREVIOUS variant selected instead of hiding real prose behind an invisible one. Not a membership
   *  leak — the caller already ran the turn. Distinct from `compaction_empty` (the marker generation's twin). */
  emptyGeneration: EMPTY_GENERATION_OP_CODE,
  /** `setSeededGreeting` targeted a slot that is not a character-voiced ASSISTANT row — only a seeded
   *  greeting has card alternates to step among. Host-only surface (the caller already sees the canon), so a
   *  coded refusal leaks nothing. */
  notGreetingRow: "not_greeting_row",
  /** `setSeededGreeting` was called after the room's FIRST USER TURN. That turn is the freeze
   *  (`freezeGreetingVolatiles`, verbs/turn.ts): volatile macros are baked into the variant and the greeting
   *  stops being malleable, so stepping it would silently discard drawn values and rewrite settled canon. The
   *  window is one-way — a coded refusal, not a NOT_FOUND (the host can see the room and the turn). */
  greetingFrozen: "greeting_frozen",
  /** `setSeededGreeting` was handed a `greetingIndex` the character's card does not have (an out-of-range
   *  step, or a card whose greetings shrank under a stale client). The verb resolves the TEXT from the card
   *  itself — it never accepts caller prose — so an unresolvable index is the only way this write can miss. */
  greetingAlternateNotFound: "greeting_alternate_not_found",
  /** `applyProseRewrite`'s VARIANT pin missed: the slot's selected variant is no longer the one the audit
   *  read — the host swiped between the ask and the yes. The rewrite was written against a different body, so
   *  landing it would silently replace prose nobody audited. Refused; canon is untouched. */
  rewriteSuperseded: "rewrite_superseded",
  /** `applyProseRewrite`'s CONTENT pin missed: the audited variant is still selected but its bytes changed
   *  (a hand edit, a continue, a freeze) since the audit read them. Same posture, different cause — refused,
   *  canon untouched. Two codes rather than one because they tell a host two different stories about their
   *  own room, and "which thing moved" is exactly what makes a refusal actionable. */
  rewriteStale: "rewrite_stale",
  /** `strikeMemory`'s content pin missed: the item the host read is gone, was summarized again, or no longer
   *  resolves to the messages it covered. A strike names the item the host read, so it is refused rather than
   *  landed on whatever now sits at that position; the view re-reads and the host decides again. */
  memoryItemStale: MEMORY_ITEM_STALE_OP_CODE,
  /** `moveMessage` would take a struck turn out of its strike: an endpoint carried past the other end, live or deleted,
   *  or a struck turn carried out past an end. The strike is a privacy act and the reorder is cosmetic, so the move is
   *  refused; the host restores the strike first to make it. Host-only surface, so the refusal leaks nothing. */
  moveLiftsStrike: "move_lifts_strike",
  /** A registered D50 prompt transform DELIBERATELY aborted the generation — an
   *  automation `transform_draft` rule or a plugin returned `{abort}` instead of a draft. Deliberately NOT the
   *  D53 skip: a broken/slow transform is skipped silently and the turn proceeds, while this is a transform
   *  saying the turn must not happen, and the author is owed the difference. The transform's owner reads its name and its
   *  own words (capped at `PROMPT_TRANSFORM_ABORT_REASON_MAX`) in the message; anyone else reads only that the room's
   *  plugin stopped the turn (`promptTransformAbortedError`). */
  promptTransformAborted: PROMPT_TRANSFORM_ABORTED_OP_CODE,
  /** B7 — a reaction write/read arrived while the room's resolved `reactionsEnabled` posture is OFF
   *  (`chatMetadata.reactionsEnabled` over the host's per-user default). The caller IS a member (the
   *  membership gate passed), so this is a coded posture refusal, not a NOT_FOUND collapse — hidden
   *  client affordances are the courtesy; THIS is the enforcement. */
  reactionsDisabled: "reactions_disabled",
  /** B7 — a segment-targeted `toggleReaction` whose claimed anchor does not resolve against the SERVER's
   *  own parse of the variant's canon (index out of range, or the span at that index is not the claimed
   *  speaker's). Almost always a benign race — the content or roster changed between the picker's parse and
   *  the write — and refusing beats silently retargeting the member's click at the whole message. */
  invalidSegment: "invalid_segment",
  /** A `setUserMacroValues` flush carried a `single-select`/`multi-select` pick that is not one of
   *  the input's DECLARED options. The pick is spliced into the author's prompt template, so an
   *  unconstrained value is arbitrary prose in someone else's prompt; the write is refused whole rather
   *  than partially cleaned, and the message names the field and the declared vocabulary so the pane can
   *  say WHICH knob went stale. The caller IS a member and `getUserMacroPicks` already hands them these
   *  options, so a coded refusal leaks nothing. The resolve-side belt (kit `resolveStaticInput`) still
   *  drops an already-STORED pick whose option was renamed away after the write. */
  unknownMacroPick: USER_MACRO_UNKNOWN_PICK_OP_CODE,
  /** A STANDALONE (out-of-turn) runtime-variable write lost its compare-and-set every attempt
   *  (`verbs/apply-standalone-variable-ops.ts`). The plane has no lock by design, so a loss means a sibling writer
   *  COMMITTED and the write re-derives; losing the bound repeatedly is therefore not contention but a
   *  defect somewhere else, and this refusal exists so it surfaces loudly instead of spinning or silently
   *  dropping the ops. Internal surface (the callers are automation/plugin ops, not a client verb). */
  variableWriteContended: "variable_write_contended",
  /** A canon APPEND lost the head allocation on every attempt (`persistence/canon-write.ts`
   *  `commitCanonAppend`). Losing once is ordinary (a sibling writer took `seq`) and the append re-allocates;
   *  losing the whole bound is not a busy chat but a defect elsewhere — a caller aiming at a fixed seq, or a
   *  head that advances faster than any writer can land — and this refusal exists so that says so instead of
   *  spinning. Internal surface (narrator/image posts; the callers were already authorized at their door). */
  canonAppendContended: "canon_append_contended",
  /** A PER-SPEAKER round asked to voice a speaker that is not among the turn context's resolved
   *  `speakerRefs` (a seat whose card read came back empty, an arbitration/wiring gap). The card section is
   *  chosen BY that ref, so there is no honest degrade: a fallback to the PRIMARY
   *  would ship one character's card under another character's name and attribute the reply to the speaker that was
   *  asked for. Refused instead (D41 no-silent-degrade). Internal surface — the callers are the turn pipeline
   *  and the host preview, both already past their own doors. */
  speakerOffRoster: "speaker_off_roster",
  /** A memory transcript row names a character the room's identity producer did not resolve. Refused rather
   *  than labelled with the id, which would put an internal id into the summarizer and embedding input.
   *  Internal surface: the memory build and recall query, both behind their own doors. */
  transcriptSpeakerUnresolved: "transcript_speaker_unresolved",
  /** A canon write whose content or reasoning is longer than `MESSAGE_TEXT_MAX_CHARS`. Refused before the batch,
   *  so nothing is stored; the detail names the field, its length and the limit. Derived from the contract home. */
  messageTooLong: MESSAGE_TOO_LONG_OP_CODE,
  /** A send or commit whose draft the macro freeze could not render within the engine's byte budget. Refused before
   *  the room is claimed or a row is written, because the degraded render is empty or partial text. Derived from the
   *  contract home. */
  messageMacroBudget: MESSAGE_MACRO_BUDGET_OP_CODE,
  /** D259 — `createInvite` with `allowSignup` under a sign-in mode that mints no signup invites. */
  inviteSignupUnavailable: "invite_signup_unavailable",
  /** D259 — `createInvite` with `allowSignup` and a missing or over-cap use count or expiry, or a target. */
  inviteSignupShape: "invite_signup_shape",
} as const;

/** The reason-code union (derived from the one tuple of values — never re-spelled). */
export type ChatOpCode = (typeof CHAT_OP_CODES)[keyof typeof CHAT_OP_CODES];

/** A coded chat operational failure — clients/tests key on `code` (one of {@link CHAT_OP_CODES}). */
export class ChatOperationError extends DomainOperationError {
  declare readonly code: ChatOpCode;
  constructor(code: ChatOpCode, message: string, detail?: DomainOperationDetail) {
    super(code, message, detail);
    this.name = this.constructor.name;
  }
}

/** What anyone else in the room reads. */
export const PROMPT_TRANSFORM_MEMBER_REFUSAL_COPY = "The room's plugin stopped this turn.";

/** The refusal a turn meets when a prompt transform ends it on purpose. Its owner reads the transform's display name and
 *  its own capped reason, as a message and as `detail`. Anyone else who triggered the turn reads only that the room's
 *  plugin stopped it: the name identifies the owner's plugin, and the id carries its slug and a process counter, so
 *  the id stays in the registry's log line and is never on the wire. `triggeredBy` is `null` for a turn no human started. */
export function promptTransformAbortedError(
  aborted: Extract<PromptTransformResult, { readonly aborted: true }>,
  triggeredBy: UserId | null,
): ChatOperationError {
  const { source, reason } = aborted;
  if (triggeredBy !== source.ownerId) {
    return new ChatOperationError(CHAT_OP_CODES.promptTransformAborted, PROMPT_TRANSFORM_MEMBER_REFUSAL_COPY);
  }
  return new ChatOperationError(CHAT_OP_CODES.promptTransformAborted, promptTransformRefusalSentence(source.name, reason), {
    [PROMPT_TRANSFORM_REFUSAL_DETAIL_KEYS.source]: source.name,
    [PROMPT_TRANSFORM_REFUSAL_DETAIL_KEYS.reason]: reason,
  });
}
