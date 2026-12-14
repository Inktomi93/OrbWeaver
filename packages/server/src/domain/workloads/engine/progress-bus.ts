// Graph-owned lifecycle/progress bus and per-workload replay ring; a late subscription retains initial
// events. Replay TTL is event-time (max `at` emitted), not wall time; cross-replica delivery needs shared pub/sub.

import { EventEmitter, on } from "node:events";
import type { WorkloadEvent } from "@orb/contracts/workloads";
import { DomainOperationError } from "@orb/kit/errors";
import type { WorkloadId } from "@orb/kit/ids";
import { createReplayBuffer } from "@orb/kit/replay-buffer";
import type { WorkloadProgressBus } from "../contract/progress-bus.ts";
import { WORKLOAD_REFUSAL_CODE } from "../substrate/admission.ts";

const MAX_LISTENERS = 256;
const REPLAY_TTL_MS = 60_000;
const WORKLOAD_EVENT_CHANNEL = "workload";

function createProgressBus(emitter: EventEmitter): WorkloadProgressBus {
  emitter.setMaxListeners(MAX_LISTENERS);
  const lifetime = new AbortController();
  let busClock = 0;
  const replay = createReplayBuffer<WorkloadId, WorkloadEvent>(REPLAY_TTL_MS, () => busClock);
  // `events.on` yields untyped arguments; membership here proves an argument is an event `emit` received.
  const emitted = new WeakSet<object>();
  const isEmitted = (value: unknown): value is WorkloadEvent => typeof value === "object" && value !== null && emitted.has(value);

  /** Throws on an empty workloadId (the subscription filters on it; empty silently drops client-side). */
  function emit(event: WorkloadEvent): void {
    if (lifetime.signal.aborted) {
      return;
    }
    if (event.workloadId === "") {
      throw new DomainOperationError(WORKLOAD_REFUSAL_CODE.eventNoId, "a WorkloadEvent must carry a non-empty workloadId (the subscription filters on it)");
    }
    busClock = Math.max(busClock, event.at);
    // A `stream` frame is LIVE ONLY: it names one generation increment, and the ring would replay a whole step's
    // tokens to the next subscriber. Skipping the record keeps the ring the run's lifecycle (what a reconnect reads);
    // the clock still advances so the TTL stays in event time.
    if (event.type !== "stream") {
      replay.record(event.workloadId, event);
    }
    emitted.add(event);
    emitter.emit(WORKLOAD_EVENT_CHANNEL, event);
  }

  function recent(workloadId: WorkloadId): readonly WorkloadEvent[] {
    return replay.snapshot(workloadId);
  }

  /** Fires on a row's LIFECYCLE (every event but a live `stream` increment): the worker re-polls the queue on a
   *  lifecycle change, never on a generated token. */
  function wake(listener: () => void): () => void {
    lifetime.signal.throwIfAborted();
    // A `stream` frame is live-only CONTENT for one room, not a queue state: waking every sleeping lane per token
    // would turn a streaming build into a scheduling storm. Subscribers still receive it through `subscribe`.
    const onEvent = (event: WorkloadEvent): void => {
      if (event.type !== "stream") {
        listener();
      }
    };
    emitter.on(WORKLOAD_EVENT_CHANNEL, onEvent);
    return () => {
      emitter.off(WORKLOAD_EVENT_CHANNEL, onEvent);
    };
  }

  async function* subscribe(workloadId: WorkloadId, signal: AbortSignal): AsyncGenerator<WorkloadEvent> {
    for await (const args of on(emitter, WORKLOAD_EVENT_CHANNEL, { signal: AbortSignal.any([signal, lifetime.signal]) })) {
      const event: unknown = args[0];
      if (isEmitted(event) && event.workloadId === workloadId) {
        yield event;
      }
    }
  }
  // The runs in flight in this process, so a cancel reaches its run at once; the runner's status poll stays as the
  // path for a cancel another process wrote.
  const inFlight = new Map<WorkloadId, () => void>();
  function trackRun(workloadId: WorkloadId, abort: () => void): () => void {
    inFlight.set(workloadId, abort);
    return () => {
      if (inFlight.get(workloadId) === abort) {
        inFlight.delete(workloadId);
      }
    };
  }
  function abortRun(workloadId: WorkloadId): boolean {
    const abort = inFlight.get(workloadId);
    abort?.();
    return abort !== undefined;
  }
  return {
    trackWorkloadRun: trackRun,
    abortWorkloadRun: abortRun,
    emitWorkloadEvent: emit,
    getRecentWorkloadEvents: recent,
    subscribeWorkloadWake: wake,
    subscribeWorkloadEvents: subscribe,
    [Symbol.dispose](): void {
      lifetime.abort();
      emitter.removeAllListeners();
      replay.clear();
    },
  };
}

/** Own the progress channel and event-time replay ring of one application graph. */
export function createWorkloadProgressBus(): WorkloadProgressBus {
  return createProgressBus(new EventEmitter());
}
