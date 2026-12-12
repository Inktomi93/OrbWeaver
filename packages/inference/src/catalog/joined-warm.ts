// One warm per key, shared by every caller that asks while it runs, and ended when no caller waits on it any more.
// A caller stops waiting on its own abort. The warm itself is aborted only when the last waiter leaves by abort, so a
// spawned daemon child never outlives everyone who asked for it, and a warm another caller still waits on keeps running.

import type { ScrubbedText } from "#contract";
import { abortableWait } from "#src/contract/abort-wait.ts";
import { ProviderError } from "#src/contract/errors.ts";

interface Flight<T> {
  readonly controller: AbortController;
  readonly work: Promise<T>;
  waiters: number;
}

/** Join `key`'s running warm, or start one with `run`, and wait on it under `signal`. */
export type JoinWarm<T> = (key: string, signal: AbortSignal, run: (warmSignal: AbortSignal) => Promise<T>) => Promise<T>;

/** A keyed set of shared warms; `cancelled` is the text a waiter's own abort rejects with. */
export function joinedWarms<T>(cancelled: ScrubbedText): JoinWarm<T> {
  const flights = new Map<string, Flight<T>>();
  const start = (key: string, run: (warmSignal: AbortSignal) => Promise<T>): Flight<T> => {
    const controller = new AbortController();
    const flight: Flight<T> = { controller, work: run(controller.signal), waiters: 0 };
    const settled = (): void => {
      if (flights.get(key) === flight) {
        flights.delete(key);
      }
    };
    flight.work.then(settled, settled);
    flights.set(key, flight);
    return flight;
  };
  return async (key, signal, run) => {
    // An already-aborted caller starts nothing: a warm begun for no waiter would spawn only to be aborted.
    const flight = flights.get(key) ?? (signal.aborted ? undefined : start(key, run));
    if (flight === undefined) {
      throw new ProviderError({ kind: "aborted", retryable: false, message: cancelled });
    }
    flight.waiters += 1;
    try {
      return await abortableWait(flight.work, signal, cancelled);
    } finally {
      flight.waiters -= 1;
      if (flight.waiters === 0 && signal.aborted) {
        if (flights.get(key) === flight) {
          flights.delete(key);
        }
        flight.controller.abort();
      }
    }
  };
}
