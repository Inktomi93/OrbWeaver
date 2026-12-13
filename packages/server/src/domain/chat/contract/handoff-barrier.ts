import type { HandoffOffer, RoomAdmission } from "@orb/contracts/chat";
import type { ChatId, ConsentingHostId, UserId } from "@orb/kit/ids";
import type { HandoffResumption } from "./context.ts";
import type { ChatOperationError } from "./errors.ts";
import type { ChatService } from "./service.ts";

export interface HandoffReservation extends Disposable {
  readonly settle: () => Promise<void>;
}

/** Single-replica custody, independent of Stop ownership and the engine's native lease. */
export interface HandoffBarrier {
  readonly tryEnter: (chatId: ChatId) => Disposable | null;
  readonly close: (chatId: ChatId) => HandoffReservation;
  /** Close the room for its removal only while no admitted work is in it, without waiting; null when work is in
   *  flight or the room is already closed. Admissions refuse until the returned hold is disposed. */
  readonly tryCloseIdle: (chatId: ChatId) => Disposable | null;
  /** The refusal for an admission `tryEnter` just turned away: `roomClosing` while a removal holds the room,
   *  `locked` while a handoff does. Read it before awaiting the caller's gate, since the closure can lift meanwhile. */
  readonly refusal: (chatId: ChatId) => ChatOperationError;
  readonly track: (chatId: ChatId, work: Promise<void>) => void;
}

/** A room's host-handoff nomination: none, or the nominee with the offer that qualifies them. They are one value because
 *  they are one nomination, so an offer never outlives its nominee. */
export type PendingHandoff = { readonly kind: "none" } | { readonly kind: "nominated"; readonly nomineeUserId: UserId; readonly offer: HandoffOffer };

/** The accept gate's verdict. `admission` is the nominee's membership proof, which the actor re-key's claim spends. A
 *  pending accept carries the outgoing host the consent read proved present and enabled: the nomination is their offer. */
export type HandoffAcceptance =
  | { readonly kind: "resume"; readonly resumption: HandoffResumption; readonly admission: RoomAdmission }
  | { readonly kind: "pending"; readonly offer: HandoffOffer; readonly admission: RoomAdmission; readonly outgoingHostUserId: ConsentingHostId };

export type AdmittedChatOperations = Pick<
  ChatService,
  | "send"
  | "commitMessage"
  | "forceCharacterTurn"
  | "swipe"
  | "continueTurn"
  | "generate"
  | "replyToTail"
  | "impersonateStream"
  | "compact"
  | "generateImage"
  | "acceptHostHandoff"
>;

export interface ChatAdmissionDeps {
  readonly barrier: HandoffBarrier;
  readonly operations: AdmittedChatOperations;
  readonly settleDeferredTurns: (chatId: ChatId) => Promise<void>;
}
