// A rolling idle-abort wrapper for streaming runners, shared so every HTTP chat runner and the agent-sdk side-generation
// turn compose the same stall guard.
//
// The window is idle time, not a whole-turn deadline: a single `AbortSignal.timeout(N)` kills a healthy stream N ms after
// it starts. Resetting the window on every received chunk means only a genuine stall trips the abort. It reads no clock,
// only timers and an AbortController.
//
// The caller-signal fold is `./abort-flatten.ts`; this file composes it with the idle timer.

import type { ScheduleOp } from "@orb/kit/time";
import type { FlattenedAbort, IdleAbort } from "#src/contract/http.ts";
import { foldAbortInto } from "./abort-flatten.ts";

// Max time a streaming HTTP call may go without a received chunk before the socket is treated as stalled and aborted.
// Long enough to ride out slow first-token latency; short enough that a wedged socket cannot pin a slot forever.
const IDLE_TIMEOUT_MS = 180_000;

// The reason an idle trip aborts with: a stalled server, not a cancel, so every wire classifies it as a retryable
// `server` failure ahead of the transport classes. The caller's own cancel still flattens to a plain `AbortError`.
class IdleTripError extends Error {
  constructor(idleMs: number) {
    super(`no data within the ${idleMs} ms idle ceiling`);
    this.name = "IdleTripError";
  }
}

/** Whether a failure is an idle trip, directly or anywhere down its `cause` chain (an SDK may wrap the reason). */
export function isIdleTrip(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current instanceof Error && !seen.has(current)) {
    if (current instanceof IdleTripError) {
      return true;
    }
    seen.add(current);
    current = current.cause;
  }
  return false;
}

/**
 * Compose an external (caller-cancel) signal with a rolling idle timeout.
 * The window is armed immediately (it covers the connection-open and first-token phase, where a stall is just as fatal
 * as one mid-stream); `reset()` restarts it per chunk; `dispose()` clears it on settle, which also detaches from the
 * caller's signal. The caller's cancel is folded in reason-flattened (`./abort-flatten.ts`), so the composed signal fires
 * on either cause.
 */
export function turnAbortSignal(external: AbortSignal, idleWindowMs: number | undefined, scheduleTimeout: ScheduleOp): IdleAbort {
  const idleMs = idleWindowMs ?? IDLE_TIMEOUT_MS;
  const controller = new AbortController();
  let cancelTimer: (() => void) | undefined;
  let settled = false;
  // Assigned before any caller can reach `dispose` (the fold is two statements below, no await between).
  let detachExternal: () => void = (): void => undefined;

  const dispose = (): void => {
    settled = true;
    detachExternal();
    cancelTimer?.();
    cancelTimer = undefined;
  };
  const reset = (): void => {
    if (settled || controller.signal.aborted) {
      return;
    }
    cancelTimer?.();
    cancelTimer = scheduleTimeout((): void => controller.abort(new IdleTripError(idleMs)), idleMs);
  };

  detachExternal = foldAbortInto(controller, external);
  // An aborted turn (caller cancel or our own stall trip) leaves no dangling timer.
  controller.signal.addEventListener("abort", dispose, { once: true });

  reset();

  return { signal: controller.signal, reset, dispose, abort: (reason): void => controller.abort(reason) };
}

/**
 * The one deadline of a non-streaming task request (embed, rerank, image embed, image generation, tokenize): a window
 * nothing resets, so it trips a server that never answers. It trips as an idle trip, so a miss classifies as a retryable
 * `server` failure and never reads as the caller's cancel. `dispose()` clears the timer.
 */
export function requestDeadline(external: AbortSignal, deadlineMs: number, scheduleTimeout: ScheduleOp): FlattenedAbort {
  const { signal, dispose } = turnAbortSignal(external, deadlineMs, scheduleTimeout);
  return { signal, dispose };
}
