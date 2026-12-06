// The pure, exhaustive bus reducer — the one sanctioned place stream/canon events touch client state.
// Stream-transient events go to the chat-stream store (the local buffer); canon events invalidate
// through the central seam. Ends in assertNever: a new ChatBusEvent member fails tsc here until the
// reducer says what it does.

import type { ChatBusEvent, ChatWarning, TurnAbortReason } from "@orb/contracts/chat";
import { OWN_SERVER_FEATURES_IGNORED_CODE } from "@orb/contracts/chat";
import { OWN_SERVER_FEATURES } from "@orb/contracts/inference";
import type { ChatId } from "@orb/kit/ids";
import type { ChatStreamApi } from "#state";
import type { Invalidation } from "../invalidation.ts";

export interface ChatBusDeps {
  readonly stream: ChatStreamApi;
  /** The central seam's bus half (`createInvalidation().invalidate`). */
  readonly invalidate: Invalidation["invalidate"];
  /** Optional user-visible surfacing for domain warnings (e.g. `image_dropped`). Takes the whole PAYLOAD,
   *  not the bare code: `settings_adjusted` carries the structured detail naming WHICH provider setting was
   *  ignored or clamped, and the copy mapper cannot write that notice from the code alone. */
  readonly onWarning?: (warning: ChatWarning, chatId: ChatId) => void;
  /** Optional user-visible surfacing for a turn abort (the `onWarning` injected-callback precedent). The
   *  bus sees EVERY turnAborted (incl. detached auto-mode turns), so it is the one place a stale-lock
   *  takeover is always observable; the reason→copy decision is wired at the composition root (the feature
   *  layer — `data/` may not import `features/`). */
  readonly onTurnAbort?: (reason: TurnAbortReason, chatId: ChatId) => void;
  /** The room DIED on the bus — a host delete, a husk reap, or the TTL sweep against a tab still sitting on
   *  the room. Invalidating alone leaves that tab pointed at a chat that no longer exists, reading its cached
   *  canon; the seam `chat-lifecycle.ts` and design §4.5 both justify the reap emit with is exactly this
   *  transition, and until R3 nothing was on the other end of it. Wired at the composition root like the two
   *  callbacks above (`data/` may not import `features/`, and the landing action is `#state`'s). */
  readonly onChatDeleted?: (chatId: ChatId) => void;
  /** A turn began on what it names — the key the warning cadence compares one turn's drops against the last. */
  readonly onTurnStarted?: (chatId: ChatId, turn: { readonly provider: string; readonly model: string }) => void;
  /** A turn ended, completed or aborted. Its `warning` events all arrive before this. */
  readonly onTurnSettled?: (chatId: ChatId) => void;
}

function assertNever(value: never): never {
  throw new Error(`applyChatBusEvent: unhandled ChatBusEvent type ${JSON.stringify(value)}`);
}

export function applyChatBusEvent(event: ChatBusEvent, deps: ChatBusDeps): void {
  switch (event.type) {
    // ── Stream-transient (the local buffer; nothing durable changed yet) ──
    case "delta":
      deps.stream.appendDelta(event.turnId, event.delta);
      return;
    // A turn was ACCEPTED — open the slot NOW (before arbitration) so Stop renders through a hung smart
    // arbitration that fires `turnStarted` only once it completes. `speakerCharacterId` is null on accept;
    // `turnStarted` re-opens the same pending slot with the resolved speaker once arbitration picks one.
    case "turnAccepted":
      // A NEW turn is starting — clear the recall axis to idle BEFORE its pre-provider recall runs (#313), so
      // the brain-icon starts clean and a memory-OFF turn shows idle, never the prior turn's stale count.
      // turnAccepted fires before assembly/recall, so this always precedes the turn's own `memoryRecall` events.
      deps.stream.resetRecall(event.chatId);
      deps.stream.beginTurn(event.chatId, {
        turnId: event.turnId,
        intent: event.intent,
        speakerCharacterId: event.speakerCharacterId,
        targetMessageId: event.targetMessageId,
      });
      return;
    case "turnStarted":
      deps.stream.beginTurn(event.chatId, {
        turnId: event.turnId,
        intent: event.intent,
        speakerCharacterId: event.speakerCharacterId,
        targetMessageId: event.targetMessageId,
      });
      deps.onTurnStarted?.(event.chatId, { provider: event.provider, model: event.model });
      return;
    // The pre-provider `{{memory}}` recall phase (#313) — the header brain-icon's live feed. Its own store
    // axis, invalidates nothing (no canon changed): recalling → recalled:N, or absent = idle.
    case "memoryRecall":
      deps.stream.setRecallPhase(event.chatId, event.phase, event.count);
      return;
    // The provider's first-token wait: the pending slot of THAT turn says the provider is starting, until its
    // `started` or its first token. Invalidates nothing; no canon changed.
    case "providerWait":
      deps.stream.setProviderWait(event.chatId, event.turnId, event.phase);
      return;
    case "reasoningStreamDone":
      return; // display affordance only; the slot keeps buffering until terminal

    case "warning":
      // The whole narrowed member IS a `ChatWarning` (the envelope keys are extra, and assignability ignores
      // them on a non-literal) — passing it whole keeps the code↔detail correlation a destructure would lose. The
      // own-server arm is the one exception: a row stored before it named its features names none, and it dropped
      // whichever were set, so it reads as every one.
      deps.onWarning?.(
        event.code === OWN_SERVER_FEATURES_IGNORED_CODE ? { code: event.code, features: event.features ?? [...OWN_SERVER_FEATURES] } : event,
        event.chatId,
      );
      return;

    // ── Turn terminals (own the slot lifecycle, then reconcile canon) ──
    case "turnCompleted":
      deps.stream.completeTurn(event.chatId, event.turnId);
      deps.onTurnSettled?.(event.chatId);
      deps.invalidate(event);
      return;
    case "turnAborted":
      deps.stream.abortTurn(event.chatId, event.turnId);
      deps.onTurnAbort?.(event.reason, event.chatId);
      deps.onTurnSettled?.(event.chatId);
      deps.invalidate(event);
      return;

    // ── Canon / attachment / lifecycle — refetch via the one seam ──
    case "messageCommitted":
      // The composer's clear-on-commit signal: a user-role commit is the caller's own just-sent row
      // landing durably. A missing view is inconclusive — don't clear (the draft stays, never a wrong
      // clear).
      if (event.view?.role === "user") {
        deps.stream.notifyUserMessageCommitted(event.chatId);
      }
      // The GHOST HANDOVER (see `state/chat-stream.ts` TurnSlot): an ASSISTANT commit is the live turn's
      // own output landing in canon, and `invalidate` below applies the very same `view` into the message
      // list — so from here the ghost is rendering bytes the canon row already carries and it yields
      // (`use-message-items.ts`), instead of holding until `turnCompleted` and unmounting onto a row the
      // refetch has not replaced yet (the measured 100-400 ms tail flash). Assistant-only: the caller's
      // own USER row commits inside this same live slot on a send.
      if (event.view?.role === "assistant") {
        deps.stream.markCommitted(event.chatId, event.messageId, event.turnId);
      }
      deps.invalidate(event);
      return;
    // A held ghost whose row is deleted before the list showed it would stand for a reply that no longer exists.
    case "messagesDeleted":
      for (const messageId of event.messageIds) {
        deps.stream.releaseHandover(event.chatId, messageId);
      }
      deps.invalidate(event);
      return;
    case "messageEdited":
    case "messageHidden":
    case "variantSelected":
    case "messagesReordered":
    case "reasoningEdited":
    case "reasoningCleared":
    case "personaSwitched":
    // B6 — a reaction landed/was withdrawn in this room. Invalidate-only: the pill row's own read is what
    // carries the reaction set, and it is deliberately NOT part of `MessageView`, so there is no client
    // state to reconcile here (the `roomEntityChanged` posture, one read narrower).
    case "reactionsChanged":
    case "worldInfoActivated":
    case "wiBookAttached":
    case "wiBookDetached":
    case "wiEntryAttached":
    case "wiEntryDetached":
    case "wiEntryScopeChanged":
      deps.invalidate(event);
      return;
    // The room is GONE. Both halves fire: the list/detail reads go stale, AND a device with this room OPEN
    // has to leave it — a cached transcript for a deleted chat is the one state the reader can neither act
    // on nor get out of.
    case "chatDeleted":
      deps.onChatDeleted?.(event.chatId);
      deps.invalidate(event);
      return;
    case "chatOpened":
      if (event.openTurnIds !== undefined) {
        deps.stream.closeDeadTurn(event.chatId, event.openTurnIds);
      }
      deps.invalidate(event);
      return;
    case "chatCreated":
    case "historyTruncated":
    case "chatUpdated":
    // An entity this room renders was edited elsewhere in the box (the entity→room bridge). Invalidate-only,
    // like `chatUpdated`: the event is id-free and carries no payload by design — every affected read is
    // re-fetched through its already-clamped verb, so there is no client state to reconcile here.
    case "roomEntityChanged":
      deps.invalidate(event);
      return;

    default:
      assertNever(event);
  }
}
