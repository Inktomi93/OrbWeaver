import type { ScheduleOp } from "@orb/kit/time";
import { ownText, ProviderError } from "#contract";
import { NO_PROVIDER_SECRETS, scrubbedCause } from "#src/contract/sanitize.ts";

/** Wait `ms` in the same timer scope as the request. An aborting `signal` rejects with a non-retryable `aborted`
 *  `ProviderError` and removes the timer and the listener, so a backoff or a poll never outlives its turn. */
export function abortableSleep(ms: number, signal: AbortSignal, scheduleTimeout: ScheduleOp): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject): void => {
    const aborted = (): ProviderError =>
      new ProviderError({ kind: "aborted", retryable: false, message: ownText`wait aborted`, cause: scrubbedCause(signal.reason, NO_PROVIDER_SECRETS) });
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const onAbort = (): void => {
      cancelTimer();
      reject(aborted());
    };
    const cancelTimer = scheduleTimeout((): void => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
