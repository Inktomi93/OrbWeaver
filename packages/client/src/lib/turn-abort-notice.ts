// The turn-notice mapper — the ONE testable home for the coupled decisions a turn's two failure surfaces
// need (owner-approved enhancement). All pure; the bus reducer + the turn-mutation hooks stay one-liners over it.
//
// WHY these functions, one home:
//   • `turnAbortNotice(reason)` — the bus-side surface. `applyChatBusEvent` sees EVERY turnAborted (SSE),
//     including detached auto-mode turns no awaiting caller sees, so the bus is the one place a stale abort
//     is always observable. `stale` → the honest notice; `user` (deliberate cancel) and `shutdown` (the server
//     closing, so the socket drops with it) → nothing; `error` →
//     nothing HERE — a real fault ALSO throws out the awaited verb and rides the tRPC error boundary
//     (query-client `meta.errorToast`), so notifying on the bus too would double-toast. Deliberate dedupe.
//   • `turnMutationToast(error, fallback)` — the hook-side surface, the ONE `errorToast` every turn-starting
//     mutation passes (send/swipe/continue/generate/impersonate/summon). Decided once, by `data.reason`:
//     `aborted` → SILENT (a stale lock rejects the AWAITED verb loudly with that op-code — server engine
//     `runInLockWithHeartbeat` — and the bus notice above already owns that surface, so a generic "couldn't
//     send" there would double-toast and say less); `locked`, `room_closing` and `host_unavailable` → the copy
//     naming that room state, which the fallback used to hide; `prompt_transform_aborted` → the server's own sentence,
//     which names the transform that refused and its reason; anything else → the caller's verb-specific
//     fallback, so a real fault still toasts and nothing genuine is swallowed.

import type { TurnAbortReason } from "@orb/contracts/chat";
import {
  PROMPT_TRANSFORM_ABORTED_OP_CODE,
  TURN_ABORTED_OP_CODE,
  TURN_HOST_UNAVAILABLE_OP_CODE,
  TURN_LOCKED_OP_CODE,
  TURN_ROOM_CLOSING_OP_CODE,
} from "@orb/contracts/chat";
import { trpcErrorMessage, trpcErrorReason } from "./trpc-error-reason.ts";
import { TURN_HOST_UNAVAILABLE_COPY, TURN_LOCKED_COPY, TURN_ROOM_CLOSING_COPY } from "./turn-refusal-copy.ts";

// The bus owns the stale-abort notice so the awaited mutation does not duplicate it.
const TURN_STALE_ABORT_COPY =
  "Generation stopped: the chat was taken over by another session. Your message wasn't saved, so nothing was added to the conversation.";

/** Bus-side: the user-visible notice for a `turnAborted` reason, or `null` for no notice. `stale` → the
 *  honest copy; `user` → silence (they cancelled); `error` → silence HERE (the tRPC error boundary owns it,
 *  see file header — notifying on both paths double-toasts). */
export function turnAbortNotice(reason: TurnAbortReason): string | null {
  switch (reason) {
    case "stale":
      return TURN_STALE_ABORT_COPY;
    case "user":
    case "error":
    case "shutdown":
      return null;
    default:
      return assertNeverReason(reason);
  }
}

function assertNeverReason(reason: never): null {
  throw new Error(`turnAbortNotice: unhandled TurnAbortReason ${JSON.stringify(reason)}`);
}

/** `true` when a turn-mutation error is the loud `aborted` lifecycle reject (a stale lock killed the awaited
 *  turn) — the toast is suppressed so the bus notice is the single stale surface. Narrow: any other code / a
 *  codeless network error is NOT silenced (a real fault still toasts). Exported for the OTHER decision that
 *  keys on the same fact: the guided wand's draft-restore, which hands a fired steer back on any failure
 *  EXCEPT this one (an abort is a user stop, not a lost steer — `use-guided-actions.ts` perFire). The toast
 *  decision itself routes through `turnMutationToast` below, never this predicate directly. */
export function isSilencedTurnAbort(error: unknown): boolean {
  return trpcErrorReason(error) === TURN_ABORTED_OP_CODE;
}

/**
 * Hook-side: the toast a turn mutation (send/swipe/continue/generate/impersonate/summon) should show for a
 * failure — or `null` for silence. ONE mapper so every turn call site answers the same outcomes the same
 * way, instead of each spelling its own `isSilencedTurnAbort(e) ? null : "Couldn't …"` ternary:
 *   • `aborted` → null (the bus's `turnAbortNotice` owns the stale surface — see the file header);
 *   • `locked`  → the honest contention copy, which the generic fallback actively HID: the reader was told
 *     "Couldn't generate that swipe" for a refusal that is neither their fault nor permanent, with no ghost
 *     and no other feedback while the OTHER turn ran;
 *   • `room_closing` → the chat is no longer available (the room is being removed, so waiting cannot help);
 *   • `host_unavailable` → the host is unavailable, never why;
 *   • `prompt_transform_aborted` → the server's sentence naming the transform and its reason;
 *   • anything else → the caller's own verb-specific fallback (a real fault still toasts, unchanged).
 */
export function turnMutationToast(error: unknown, fallback: string): string | null {
  return isSilencedTurnAbort(error) ? null : (turnRoomStateCopy(error) ?? turnTransformRefusalCopy(error) ?? fallback);
}

// The server's own sentence for a turn a prompt transform ended on purpose, else `null`. It names the transform and
// carries the transform's reason, both written by the plugin or rule that refused, so the client states it as sent. The
// composer's failure line prints the same sentence from the failure's message.
function turnTransformRefusalCopy(error: unknown): string | null {
  return trpcErrorReason(error) === PROMPT_TRANSFORM_ABORTED_OP_CODE ? trpcErrorMessage(error) : null;
}

/** The copy for a turn refused because of the room's state (`locked`, `room_closing`, `host_unavailable`), else `null`.
 *  The one home of that mapping: the toast and the composer's failure line both read it. */
export function turnRoomStateCopy(error: unknown): string | null {
  const reason = trpcErrorReason(error);
  if (reason === TURN_LOCKED_OP_CODE) {
    return TURN_LOCKED_COPY;
  }
  if (reason === TURN_ROOM_CLOSING_OP_CODE) {
    return TURN_ROOM_CLOSING_COPY;
  }
  return reason === TURN_HOST_UNAVAILABLE_OP_CODE ? TURN_HOST_UNAVAILABLE_COPY : null;
}
