// Pre-commit-safe retry for streaming HTTP runners. It retries 429 and 5xx with jittered exponential backoff only while
// no token has streamed to the caller: once `onDelta` has fired the stream has committed, and a retry would replay tokens
// to the UI, so the error is surfaced instead. The agent-sdk runner has the SDK's own internal retry.
//
// DETERMINISM (`Spine-Testing.md` §3): the jitter RNG and the `resetsAt`-proximity clock are injected through
// `RetryOptions`, with no ambient `Math.random` or `Date.now` on the production path. `random` and `scheduleTimeout` are
// required; `now` is optional, and without it the `resetsAt` shortcut is skipped (pure exponential backoff).
//
// TRACE VOCABULARY: every retry decision annotates the active request span (`addSpanEvent`, a no-op when there is none):
// `provider.retry` {attempt, kind, delayMs} per scheduled backoff, and exactly one `provider.retry.abandoned`
// {attempt, kind, reason} when the loop gives up. The thrown error cannot distinguish "a delta had already streamed" from
// "attempts exhausted", and a turn that succeeds on attempt 3 looks merely slow.

import type { ScheduleOp } from "@orb/kit/time";
// The span-event seam: the package never imports the tracer. The composition root hands the request span's `addSpanEvent`
// in through the backend deps, and a test that passes none gets a silent no-op.
import type { AddSpanEvent } from "#contract";
import { ProviderError } from "#contract";
import type { RetryOptions } from "#src/contract/http.ts";
import { PROVIDER_RETRY_ABANDONED_EVENT, PROVIDER_RETRY_EVENT } from "./provider-log.ts";

const NO_SPAN_EVENT: AddSpanEvent = () => undefined;

export const DEFAULT_MAX_ATTEMPTS = 3; // total tries including the first
const DEFAULT_BASE_MS = 500; // first sleep
const DEFAULT_MAX_MS = 8000; // cap on any single sleep
const RESETS_AT_NEAR_MS = 30_000; // honor a rate-limit `resetsAt` only when it's this near
const BACKOFF_FACTOR = 2;
const JITTER_SPREAD = 0.4; // ±20% jitter band
const JITTER_CENTER = 0.5; // RNG midpoint (random() in [0,1) → jitter in [0.8, 1.2))

// Choose the sleep (ms) before the upcoming retry. When a rate-limit `resetsAt` within `RESETS_AT_NEAR_MS` is known and a
// clock is injected, wait until it; otherwise exponential backoff (`base * 2^(attempt-1)`) with ±20% jitter, capped at
// `maxMs`.
function computeBackoffMs(attempt: number, err: ProviderError, opts: RetryOptions): number {
  const baseMs = opts.baseMs ?? DEFAULT_BASE_MS;
  const maxMs = opts.maxMs ?? DEFAULT_MAX_MS;
  if (err.kind === "rate_limit" && err.resetsAt !== undefined && opts.now !== undefined) {
    const wait = err.resetsAt - opts.now();
    if (wait > 0 && wait <= RESETS_AT_NEAR_MS) {
      return Math.min(wait, maxMs);
    }
  }
  const exp = baseMs * BACKOFF_FACTOR ** (attempt - 1);
  const jitter = 1 + (opts.random() - JITTER_CENTER) * JITTER_SPREAD;
  return Math.min(Math.max(0, Math.round(exp * jitter)), maxMs);
}

// Sleep that resolves on whichever fires first: the timer or the abort signal. An interrupting signal throws an
// `aborted` `ProviderError`, so the retry loop surfaces it as the turn error rather than waiting out the backoff.
function abortableSleep(ms: number, signal: AbortSignal, scheduleTimeout: ScheduleOp): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject): void => {
    if (signal.aborted) {
      reject(new ProviderError({ kind: "aborted", retryable: false, message: "backoff aborted" }));
      return;
    }
    const onAbort = (): void => {
      cancelTimer();
      reject(new ProviderError({ kind: "aborted", retryable: false, message: "backoff aborted" }));
    };
    const cancelTimer = scheduleTimeout((): void => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// Why the loop stopped, in the order the guard tests it: `committed` wins, because a delta that already streamed
// forecloses a retry however retryable the error or however many attempts remain.
const ABANDON_REASON = { committed: "committed", exhausted: "exhausted", nonRetryable: "non-retryable" } as const;
type AbandonReason = (typeof ABANDON_REASON)[keyof typeof ABANDON_REASON];

function abandonReason(committed: boolean, retryable: boolean): AbandonReason {
  if (committed) {
    return ABANDON_REASON.committed;
  }
  return retryable ? ABANDON_REASON.exhausted : ABANDON_REASON.nonRetryable;
}

/**
 * Run an async op with pre-first-delta retry. The op signals "a delta streamed" via the `markCommitted()`
 * it receives; once committed, no further retry happens (a replay would duplicate tokens). `classify` turns
 * a raw thrown value into a {@link ProviderError} so the policy can read `retryable` + `resetsAt`. The
 * ORIGINAL error is re-thrown (the classification is only for the policy decision).
 */
export async function runWithPreCommitRetry<T>(
  op: (markCommitted: () => void) => Promise<T>,
  classify: (err: unknown) => ProviderError,
  opts: RetryOptions,
): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const addSpanEvent = opts.addSpanEvent ?? NO_SPAN_EVENT;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    // A property of an object, not a `let`: the checker narrows a `let` to `false` inside the catch, but `op`
    // flips this flag mid-stream before it throws.
    const stream = { committed: false };
    const markCommitted = (): void => {
      stream.committed = true;
    };
    try {
      return await op(markCommitted);
    } catch (raw) {
      lastError = raw;
      const mapped = classify(raw);
      const exhausted = attempt >= maxAttempts;
      if (stream.committed || !mapped.retryable || exhausted) {
        // The thrown error cannot say why the loop stopped, so the span carries it.
        addSpanEvent(PROVIDER_RETRY_ABANDONED_EVENT, { attempt, kind: mapped.kind, reason: abandonReason(stream.committed, mapped.retryable) });
        throw raw;
      }
      const delayMs = computeBackoffMs(attempt, mapped, opts);
      // Without this event a turn that succeeds on attempt 3 shows a clean span that is merely slow.
      addSpanEvent(PROVIDER_RETRY_EVENT, { attempt, kind: mapped.kind, delayMs });
      opts.onRetry?.({ attempt, maxAttempts, delayMs, error: mapped });
      await abortableSleep(delayMs, opts.signal, opts.scheduleTimeout);
    }
  }
  // Unreachable for maxAttempts >= 1 (the final attempt returns or throws); satisfies the return type.
  throw lastError;
}
