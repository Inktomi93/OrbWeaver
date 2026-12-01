// The in-memory flight recorders one composition root owns: its logger feeds the log ring, its request middleware
// the request ring, its request roots the trace ring, its wire-capture sink the capture and outcome rings, a buddy
// build's own writes the buddy-trace ring, and its /api/_debug surface and bug report read them.
// ASSUMES(single-replica): an admin browsing /api/_debug on a multi-replica deploy sees only the replica they hit.

import type { BuddyTraceRecord } from "@orb/contracts/buddy";
import { createBoundedRing } from "@orb/kit/bounded-ring";
import type { ObservabilityRings, RequestRecord } from "./contract/logging.ts";
import { createWireRings } from "./debug/wire-capture.ts";
import { createTraceRing } from "./tracing.ts";

export type { ObservabilityRings } from "./contract/logging.ts";

const LOG_RING_CAPACITY = 2000;
const REQUEST_RING_CAPACITY = 500;
/** A build is at most 40 steps, each with its commands and refusals, so this holds a few builds' worth: enough for the
 *  build under investigation and the one before it. Sized to the loop's ceiling, not to a user count. */
const BUDDY_TRACE_RING_CAPACITY = 1024;

/** One request-ring row, each field named, so a field added to the ring must be added here to reach the
 *  `/api/_debug/requests` read and the bug report (D360). */
export function requestRecordRow(record: RequestRecord): RequestRecord {
  return {
    id: record.id,
    method: record.method,
    path: record.path,
    status: record.status,
    durationMs: record.durationMs,
    at: record.at,
    ...(record.userId === undefined ? {} : { userId: record.userId }),
  };
}

/** A root's empty rings; the composition root builds them once and hands the same object to every writer and reader. */
export function createObservabilityRings(): ObservabilityRings {
  return {
    logs: createBoundedRing(LOG_RING_CAPACITY),
    requests: createBoundedRing(REQUEST_RING_CAPACITY),
    traces: createTraceRing(),
    buddyTrace: createBoundedRing<BuddyTraceRecord>(BUDDY_TRACE_RING_CAPACITY),
    ...createWireRings(),
  };
}
