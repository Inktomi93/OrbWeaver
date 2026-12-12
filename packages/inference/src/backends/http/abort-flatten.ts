// The one home for folding a caller's AbortSignal into a signal this package owns, and so of the reason-flattening law
// every provider call obeys.
//
// THE TRAP: `AbortSignal.any([external, mine])` propagates the source signal's `reason`, and a signal handed to `fetch`
// makes that reason the value the fetch promise rejects with. A caller's abort reason then becomes the error the transport
// classifier reads: `classifyTransport` (`./error-classify.ts`) takes only the platform's `DOMException` as an abort and
// matches `TRANSIENT_TRANSPORT_RE`'s transport words over any other error's message, so a domain abort whose reason merely
// contains one of those words ("timeout waiting for the user") classifies a deliberate cancellation as a retryable
// `server` fault. The pre-commit retry loop
// (`./retry.ts`) then re-runs the cancelled call and bills for it again.
//
// THE RULE: never compose with `.any`. Re-abort this package's own controller with no argument, so every cause flattens to
// a plain `AbortError` and the provider taxonomy stays independent of any caller's abort vocabulary. The cancellation
// still propagates at the same instant; only the reason is dropped.
//
// `packages/server/src/domain/rpg/flush-barrier.ts` folds the same way for the same reason; the domain cannot import this
// package's internals, so its header cites this law.

import type { ScheduleOp } from "@orb/kit/time";
import type { FlattenedAbort } from "#src/contract/http.ts";

/**
 * Fold `external`'s cancellation into `controller` by RE-ABORTING it with no argument — never
 * `AbortSignal.any` (see the file header: `.any` propagates the reason, and the reason poisons the transport
 * classifier). An already-aborted `external` aborts synchronously, so a call entered post-cancel never
 * reaches the wire. Returns the detach function for the fold's listener.
 */
export function foldAbortInto(controller: AbortController, external: AbortSignal): () => void {
  const onAbort = (): void => controller.abort();
  if (external.aborted) {
    controller.abort();
  } else {
    external.addEventListener("abort", onAbort, { once: true });
  }
  return (): void => external.removeEventListener("abort", onAbort);
}

/** {@link foldAbortInto} over a fresh controller — the whole primitive for a caller that only needs a
 *  reason-free mirror of someone else's signal (the role-dispatch seam). */
export function flattenAbortSignal(external: AbortSignal): FlattenedAbort {
  const controller = new AbortController();
  const dispose = foldAbortInto(controller, external);
  return { signal: controller.signal, dispose };
}

/** A per-request deadline composed with the caller's cancel: fires on either, reason-flattened. `dispose()`
 *  on settle also clears the deadline's timer. */
export function deadlineSignal(external: AbortSignal, deadlineMs: number, scheduleTimeout: ScheduleOp): FlattenedAbort {
  const controller = new AbortController();
  const detach = foldAbortInto(controller, external);
  const cancelTimer = scheduleTimeout(() => {
    controller.abort();
  }, deadlineMs);
  return {
    signal: controller.signal,
    dispose: (): void => {
      cancelTimer();
      detach();
    },
  };
}
