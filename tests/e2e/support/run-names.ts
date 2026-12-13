// Names a spec gives the rows it creates, without reading the wall clock (Spine-Testing §3). The run token keeps a
// name apart from every earlier run's rows, which a dev-target run's database still holds; the worker band keeps
// it apart from every other name in this run.

import type { SocketId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import type { SeededIds } from "@orb/testkit/iso";
import { test } from "@playwright/test";
import { E2E_RUN_TOKEN } from "./modes.ts";
import { workerIds } from "./worker-ids.ts";

const bands = new Map<number, SeededIds>();

/** The calling worker's seeded id band, ONE per worker: a band drawn twice in one worker would mint the ids an
 *  earlier case already drew (the generator is deterministic), so every name and typed id shares the memo. */
export function runIds(): SeededIds {
  const { workerIndex } = test.info();
  const existing = bands.get(workerIndex);
  if (existing !== undefined) {
    return existing;
  }
  const created = workerIds(workerIndex);
  bands.set(workerIndex, created);
  return created;
}

/** `<prefix>-<run token>-<seeded uuid>`, drawn from the calling test's worker band; call it inside a test or hook. */
export function runName(prefix: string): string {
  return `${prefix}-${E2E_RUN_TOKEN}-${runIds().uuid()}`;
}

// A handle admits `SIGNUP_HANDLE_MAX_CHARS`, which the full run name exceeds. Six hex digits of the token's UUID tail
// keep the run apart; the seeded UUID's last eight hex digits are its counter, so they keep the draw apart.
const RUN_TAIL_HEX = 6;
const DRAW_COUNTER_HEX = 8;

/** A stream socket id for one collection, drawn like {@link runName}: a worker started after a failure takes a new band. */
export function runSocketId(): SocketId {
  return brandedId("SocketId").parse(runName("sse-socket"));
}

/** `<prefix>-<run tail>-<draw counter>`: the short form of {@link runName} for a handle, a subject or a marker. */
export function runMarker(prefix: string): string {
  return `${prefix}-${E2E_RUN_TOKEN.slice(-RUN_TAIL_HEX)}-${runIds().uuid().slice(-DRAW_COUNTER_HEX)}`;
}
