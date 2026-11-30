// infra/plugin-host/rejection-tracker — a guest promise rejection that nothing handles reaches the instance's log once.
//
// The engine reports a rejection with no reaction when it happens, and again when a reaction is attached later. A
// report waits here until the job pump that ran the rejecting code has drained the queue (`pumpGuestJobs`): a handler
// attached anywhere in that drain cancels it, and what is left is logged once, inside the pump's own span. A reaction
// attached after that drain logs nothing more.
//
// The tracker callback runs inside the engine while guest code is on the stack, so it reads nothing from the realm. It
// keeps a dup of the promise, which pins the address the engine names the promise by, so a later "handled" report
// matches its entry without a call back into the realm; and a dup of the reason, read only at report. Both are
// host-owned handles, released at report or at teardown before the context: a handle alive at `ctx.dispose()` aborts
// the shared WASM module.
//
// A guest can drive its Worker's WASM memory to the wall before it rejects. A copy, or a read of the reason at report,
// then finds no memory and throws `QuickJSHostAllocationFailed` having taken no reference
// (vendor/quickjs-emscripten/patches/0005-heap-slot-failure-holds-no-reference.patch and
// vendor/quickjs-emscripten/patches/0006-host-allocation-failure-throws.patch). Such a rejection is counted, never
// held, and the copy that did succeed is released, so teardown finds nothing leaked.
//
// Past the held count a rejection keeps only a dup of its promise, no reason, so a later reaction on it still cancels
// the count: a rejection that was handled within the drain is not unhandled, and is never reported as one. A pinned
// promise lives in the guest's heap, so the guest's memory limit bounds how many a guest can have the host hold.

import { PLUGIN_LOG_LINES_MAX } from "@orb/contracts/plugin";
import type { QuickJSContext, QuickJSHandle } from "quickjs-emscripten-core";
import { errors } from "quickjs-emscripten-core";

/** Where the tracker reports: one unhandled rejection by its reason, a count past what it holds, and a count it had no
 *  memory to hold. All run inside the pump's span; `rejected` may read the reason through the marshal and must not keep
 *  the handle. */
export interface RejectionReport {
  readonly rejected: (reason: QuickJSHandle) => void;
  readonly untracked: (count: number) => void;
  readonly unheld: (count: number) => void;
}

interface TrackedRejection {
  readonly promise: QuickJSHandle;
  readonly reason: QuickJSHandle;
}

interface RejectionTracker {
  readonly unreported: Map<number, TrackedRejection>;
  /** Rejections past the held count that are still unhandled since the last report, by their pinned promise. */
  readonly overflow: Map<number, QuickJSHandle>;
  /** Rejections whose handle copy found no memory since the last report. */
  unheld: number;
  readonly report: RejectionReport;
}

function isAllocationFailure(error: unknown): boolean {
  return error instanceof errors.QuickJSHostAllocationFailed;
}

// Both copies, or neither: a promise copy kept without its reason would outlive the report.
function hold(promise: QuickJSHandle, reason: QuickJSHandle): TrackedRejection | null {
  let promiseCopy: QuickJSHandle | undefined;
  try {
    promiseCopy = promise.dup();
    return { promise: promiseCopy, reason: reason.dup() };
  } catch (error) {
    promiseCopy?.dispose();
    if (isAllocationFailure(error)) {
      return null;
    }
    throw error;
  }
}

/** Weak by construction, like the CPU guard: it must never keep a disposed context alive.
 *
 *  ASSUMES(single-replica): no DB-backed replacement seam exists or is sensible. The state keys off a live
 *  `QuickJSContext` inside this process's WASM runtime, and a held rejection is a handle into that interpreter, not
 *  durable data; a replica running its own guests holds its own contexts and its own trackers. */
const TRACKERS = new WeakMap<QuickJSContext, RejectionTracker>();

function release(tracked: TrackedRejection): void {
  tracked.promise.dispose();
  tracked.reason.dispose();
}

function releaseOverflow(tracker: RejectionTracker): void {
  for (const promise of tracker.overflow.values()) {
    promise.dispose();
  }
  tracker.overflow.clear();
}

// A reaction reached a rejected promise: it is no longer unhandled, held in full or by its promise alone.
function forget(tracker: RejectionTracker, promiseId: number): void {
  const tracked = tracker.unreported.get(promiseId);
  if (tracked !== undefined) {
    tracker.unreported.delete(promiseId);
    release(tracked);
  }
  tracker.overflow.get(promiseId)?.dispose();
  tracker.overflow.delete(promiseId);
}

function holdPromise(tracker: RejectionTracker, promise: QuickJSHandle, promiseId: number): void {
  try {
    tracker.overflow.set(promiseId, promise.dup());
  } catch (error) {
    if (!isAllocationFailure(error)) {
      throw error;
    }
    tracker.unheld += 1;
  }
}

/** Install the context-lifetime rejection tracker. Called once per context at boot, before any guest source runs. */
export function installRejectionTracker(ctx: QuickJSContext, report: RejectionReport): void {
  const tracker: RejectionTracker = { unreported: new Map(), overflow: new Map(), unheld: 0, report };
  TRACKERS.set(ctx, tracker);
  ctx.runtime.setPromiseRejectionTracker(({ promise, reason, isHandled, promiseId }) => {
    if (isHandled) {
      forget(tracker, promiseId);
      return;
    }
    // The ring keeps no more lines than this per drain, so only the promise is held past it, never the reason.
    if (tracker.unreported.size >= PLUGIN_LOG_LINES_MAX) {
      holdPromise(tracker, promise, promiseId);
      return;
    }
    const tracked = hold(promise, reason);
    if (tracked === null) {
      tracker.unheld += 1;
      return;
    }
    tracker.unreported.set(promiseId, tracked);
  });
}

/** Report every rejection still unhandled after a job drain, then forget it. Call it inside the pump's span, after the
 *  drain, while the window has time left: the report reads each reason, which can run guest code. */
export function reportUnhandledRejections(ctx: QuickJSContext): void {
  const tracker = TRACKERS.get(ctx);
  if (tracker === undefined || (tracker.unreported.size === 0 && tracker.overflow.size === 0 && tracker.unheld === 0)) {
    return;
  }
  // Take the batch first: a reason read can reject another promise, which waits for the next drain.
  const batch = [...tracker.unreported.values()];
  tracker.unreported.clear();
  const untracked = tracker.overflow.size;
  releaseOverflow(tracker);
  let { unheld } = tracker;
  tracker.unheld = 0;
  for (const tracked of batch) {
    try {
      tracker.report.rejected(tracked.reason);
    } catch (error) {
      // Reading the reason found the heap full: the rejection is counted instead.
      if (!isAllocationFailure(error)) {
        throw error;
      }
      unheld += 1;
    } finally {
      release(tracked);
    }
  }
  if (untracked > 0) {
    tracker.report.untracked(untracked);
  }
  if (unheld > 0) {
    tracker.report.unheld(unheld);
  }
}

/** Release every held rejection without reporting it. Call it at teardown, before the context is disposed. */
export function releaseRejections(ctx: QuickJSContext): void {
  const tracker = TRACKERS.get(ctx);
  if (tracker === undefined) {
    return;
  }
  for (const tracked of tracker.unreported.values()) {
    release(tracked);
  }
  tracker.unreported.clear();
  releaseOverflow(tracker);
  tracker.unheld = 0;
}
