import type { ScheduleOp } from "@orb/kit/time";
import { ProviderError } from "#contract";

/** Wait `ms` in the same timer scope as the request. An aborting `signal` rejects with a non-retryable `aborted`
 *  `ProviderError` and removes the timer and the listener, so a backoff or a poll never outlives its turn. */
export function abortableSleep(ms: number, signal: AbortSignal, scheduleTimeout: ScheduleOp): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject): void => {
    const aborted = (): ProviderError => new ProviderError({ kind: "aborted", retryable: false, message: "wait aborted", cause: signal.reason });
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
