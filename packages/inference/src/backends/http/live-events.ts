// The hosted wires' live `onEvent` channel: the retry wait and the rate-limit rejection reach the caller as they begin,
// not when the turn settles. A pre-commit retry is the one wait an HTTP turn can name mid-request, and its backoff
// sleep is where a 429's rate-limit wait happens. Context compaction is not a hosted-wire event: the transcript is
// trimmed before the request is built, never during it.
//
// ONE EMISSION EACH: `settle` hands the caller the events the turn folded at its end and records the live ones on
// the result, so a reader of `ChatResult.events` sees the retry and a reader of `onEvent` sees it once.

import type { Clock } from "@orb/kit/time";
import type { ChatEvent, ChatResult } from "#contract";
import type { RetryOptions } from "#src/contract/http.ts";

export interface LiveEvents {
  /** Pass as `RetryOptions.onRetry`. */
  readonly onRetry: NonNullable<RetryOptions["onRetry"]>;
  /** Call when an attempt's response headers arrive. Ends a rate-limit rejection this turn announced. */
  readonly onResponse: () => void;
  /** Emit the result's own events and fold the live ones into it. */
  readonly settle: (turn: ChatResult) => ChatResult;
}

export function createLiveEvents(onEvent: ((event: ChatEvent) => void) | undefined, now: Clock): LiveEvents {
  const sent: ChatEvent[] = [];
  let rejected = false;
  const emit = (event: ChatEvent): void => {
    sent.push(event);
    onEvent?.(event);
  };
  return {
    onRetry: ({ attempt, maxAttempts, delayMs, error }): void => {
      const at = now();
      emit({ kind: "api_retry", at, attempt, maxRetries: maxAttempts - 1, retryDelayMs: delayMs, errorStatus: error.apiErrorStatus ?? null });
      if (error.kind === "rate_limit") {
        rejected = true;
        emit({
          kind: "rate_limit",
          at,
          status: "rejected",
          rateLimitType: undefined,
          resetsAt: error.resetsAt,
          utilization: undefined,
          isUsingOverage: undefined,
        });
      }
    },
    onResponse: (): void => {
      if (!rejected) {
        return;
      }
      rejected = false;
      emit({
        kind: "rate_limit",
        at: now(),
        status: "allowed",
        rateLimitType: undefined,
        resetsAt: undefined,
        utilization: undefined,
        isUsingOverage: undefined,
      });
    },
    settle: (turn): ChatResult => {
      for (const event of turn.events) {
        onEvent?.(event);
      }
      return sent.length === 0 ? turn : { ...turn, events: [...sent, ...turn.events] };
    },
  };
}
