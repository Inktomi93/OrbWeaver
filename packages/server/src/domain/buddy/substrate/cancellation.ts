// domain/buddy/substrate/cancellation — the ONE reading of "the caller went away". Every verb that runs work on the
// caller's request threads the request's signal; a failure raised after it fired is the caller's cancel, never a provider
// fault, so it ends as `BUDDY_OP_CODES.cancelled` with the provider's own abort carried as its cause.

import { DomainOperationError } from "@orb/kit/errors";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "../contract/errors.ts";

/** End the verb on the caller's cancel. A no-op before the signal fires, so a caller's own failure is never relabelled
 *  as a cancel; the cause stays on the error for a stack that wants to read it. */
export function throwIfCancelled(signal: AbortSignal, cause: unknown): void {
  if (!signal.aborted) {
    return;
  }
  const cancelled = new DomainOperationError(BUDDY_OP_CODES.cancelled, BUDDY_MESSAGES.cancelled);
  cancelled.cause = cause;
  throw cancelled;
}
