// Shared owner data and injected operations; implementations and authority resolution stay in server domains.
// An op two server domains read keeps its params here beside it (D367).

import type { AdmittedFunder, CharacterId, ChatId, ChatParticipantId, UserId } from "@orb/kit/ids";
import type { IanaTimeZone } from "@orb/kit/time";
import type { Principal } from "#identity";
import type { PromptTemplateMode } from "#imagery";
import type { BindingActor } from "#inference";
import type { UserMacroSpec } from "#preset";
import type { DroppedAppendFanEvent, DurableChatBusEvent, LiveOnlyChatBusEvent, PromptTransform, TurnInitiator } from "./bus.ts";
import type { GuidedSteer } from "./metadata.ts";
import type { HistoryFloorSeq } from "./roster.ts";
import type { TurnOutcome } from "./views.ts";

declare const viewerVisibilityBrand: unique symbol;

/** ONE human's read-visibility over ONE chat — membership AND the D16 canon floor as a SINGLE value, because
 *  they are one inseparable answer. `historyFloorSeq` is the INCLUSIVE `messages.seq` floor this viewer may
 *  read from (`NO_HISTORY_FLOOR` = 0 = unclamped); it is DERIVED by the one resolver
 *  (`substrate/auth/clamp::resolveHistoryFloorSeq`), never re-computed by the consumer. There is deliberately
 *  no "member: yes" projection without the floor — a consumer that only wants membership still receives the
 *  floor, so "forgot to clamp" is unrepresentable rather than merely discouraged.
 *
 *  Branded, so a hand-built answer does not compile. Only chat's resolver mints one, in a chat-private registry that a
 *  canon read checks by object identity, so a spread copy with a defaulted floor is refused when the read runs. */
export interface ViewerVisibility {
  readonly [viewerVisibilityBrand]: true;
  /** The chat this answer was resolved for. A canon read refuses the answer for any other chat: a host's unclamped,
   *  hidden-reading answer for their own room would otherwise open another room's pre-join and hidden canon. */
  readonly chatId: ChatId;
  readonly historyFloorSeq: HistoryFloorSeq;
  /** The D106 hidden-content verdict for THIS viewer: `true` ⇒ they read hidden-class spans
   *  (`<lie>`/`<ofilter>`) verbatim — the host reveal plane; `false` ⇒ a member, whose canon must be
   *  hidden-stripped before any cross-domain consumer serves the body. Chat's ONE `viewerReadsHidden` home derives
   *  it from the seat. The answer carries no role, so a cross-domain consumer (the plugin realm) can only read the
   *  verdict and never re-derives the host bit itself (Spine-Identity-and-Auth §2c). */
  readonly readsHidden: boolean;
}

/** Is the caller a present participant of the chat? */
export type CallerInChatOp = (caller: Principal, chatId: ChatId) => Promise<boolean>;

/** The room picture or prompt preview a caller asks for: its mode and the character it is of, if it names one. */
interface RoomPictureAsk {
  readonly mode: PromptTemplateMode;
  readonly subjectCharacterId: CharacterId | undefined;
}

/** Whose authority a room picture spends, and what of that authority's past pictures the caller may reuse. */
export interface RoomRunAs {
  readonly principal: Principal;
  /** The account the picture spends: the room's consenting host, which the seat check just proved. */
  readonly funder: AdmittedFunder;
  /** The epoch-ms instant a member's history floor opens at: only pictures made at or after it are theirs to reuse.
   *  `null` when the caller reads the room's whole history (the host, or a member with full visibility). */
  readonly reuseFloorAt: number | null;
  /** Whether the picture may join a gallery of the run-as principal's character. `false` for a member while the
   *  host's member-pictures switch is off: the host has withheld its characters, so no member picture lands there. */
  readonly mayJoinGallery: boolean;
}

/** The principal a room picture or prompt preview runs as: the room host (D298). Refuses a caller the room does not
 *  admit and a member's subject that is not a present character seat, with the leak-free not-found, and a member's
 *  portrait or named subject while the host's member-pictures switch is off. */
export type ResolveRoomRunAsOp = (caller: Principal, chatId: ChatId, ask: RoomPictureAsk) => Promise<RoomRunAs>;

/**
 * `requestTurn` — the NON-HUMAN turn seam. PRINCIPAL-FREE by design: it
 * is NOT on `ChatService` and never routed — it is an injected op the composition root hands automation's
 * `trigger_turn` arm and the Tier-2 plugin membrane's `turn.trigger` host-fn. The verb resolves the funding
 * host from the room itself (never a caller-supplied id), gates the initiator's membership, threads the origin
 * onto the reply slot, and runs the turn through the SAME engine path a human send clears — the per-chat turn
 * lock and the cascade-depth cap included. (Automation's own rate gate is the spend wall, and
 * it sits in the arm above this op.)
 */
export interface RequestTurnParams {
  readonly chatId: ChatId;
  /** The non-human origin stamped on the reply slot (`"automation"` | `"plugin"`) — the cascade guard's label
   *  (depth is the lever, not the label). A caller may not pass `"human"` here (see the verb's guard), and
   *  `"import"` names only slots the bulk-import seam wrote, never a requested turn. */
  readonly initiator: Exclude<TurnInitiator, "import">;
  /** The responsible human (D19): the rule AUTHOR / plugin INSTALLER. Owns attribution and abort rights and
   *  must be a PRESENT participant (else a leak-free NOT_FOUND). The room's frozen host funds and runs the
   *  turn. */
  readonly triggeredBy: UserId;
  /** The parent depth + 1. Stamped on the reply slot so the reply's events resolve
   *  their cascade depth; the verb REFUSES a value past `AUTOMATION_DEPTH_HARD_CAP` (the plugin-path belt —
   *  automation's dispatch gate already bounds its own path). */
  readonly automationDepth: number;
  /** Force the speaker; absent ⇒ normal arbitration. */
  readonly speakerCharacterId?: CharacterId | undefined;
  /** A one-turn guided steer (the rendered `guidedTemplate`) placed via GATHER→BUILD, exactly like a human
   *  send's `guided`. */
  readonly guided?: GuidedSteer | undefined;
  /** The binding actor whose own chat binding the turn folds before the funder's (an automation rule's). */
  readonly actor?: BindingActor | undefined;
  /** The clock the turn's time macros read. No viewer drives this turn, so the caller states its ruled zone:
   *  an automation rule's own stamped clock, else UTC. */
  readonly timeZone: IanaTimeZone;
}
export type RequestTurnOp = (params: RequestTurnParams) => Promise<TurnOutcome>;

/** `seq: null` has no durable cursor: a live-only event, or a dropped append that still fans (D342). */
export type ChatLivePublish =
  | { readonly seq: number; readonly event: DurableChatBusEvent }
  | { readonly seq: null; readonly event: LiveOnlyChatBusEvent | DroppedAppendFanEvent };

export interface TurnRetrievalEvents {
  readonly onRerankUnavailable: () => void;
  readonly onIndexUnavailable: () => void;
  /** A built-in model the retrieval needs is downloading; the retrieval still waits for it. */
  readonly onModelDownloading?: (() => void) | undefined;
}

/** Register a prompt transform; idempotent by id, so a re-register replaces the prior one. */
export type RegisterPromptTransformOp<Signal> = (transform: PromptTransform<Signal>) => void;

/** Deregister a prompt transform by id; a no-op for an unknown id. */
export type UnregisterPromptTransformOp = (id: string) => void;

/** A user's per-chat read of the chat's authored user macros. */
export type ReadChatUserMacrosOp = (chatId: ChatId) => Promise<readonly UserMacroSpec[]>;

/** The common chat-scoped verb input: the acting principal and the room. */
export interface ChatScopedParams {
  readonly principal: Principal;
  readonly chatId: ChatId;
}

/** One present character seat of a room (`kind='character'`, not departed): the participant row and the card it
 *  seats. A roster preset classifies and re-stamps seats by it; a host handoff offers a subset of them. */
export interface PresentCharacterSeat {
  readonly participantId: ChatParticipantId;
  readonly characterId: CharacterId;
}
