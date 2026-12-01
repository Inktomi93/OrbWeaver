import type { BuddyTraceRecord } from "@orb/contracts/buddy";
import type { WireCapture } from "@orb/contracts/debug";
import type { BoundedRing } from "@orb/kit/bounded-ring";
import type { UserId } from "@orb/kit/ids";
import type { HonoRequest } from "hono";
import type pino from "pino";
import type { TraceRing } from "./tracing.ts";
import type { WireOutcome } from "./wire-capture.ts";

/** A root's pino logger; pino v10 exports it only as a member of the `pino` namespace. */
export type Logger = pino.Logger;

/** Request-ring metadata carries the resolved identity only after its existing request scope binds it. */
export interface RequestRecord {
  id: string;
  method: HonoRequest["method"];
  path: HonoRequest["path"];
  status: Response["status"];
  durationMs: number;
  at: number;
  userId?: UserId;
}

/** One root's flight recorders (`createObservabilityRings`). Log lines stay serialized; the debug reads parse them lazily. */
export interface ObservabilityRings {
  readonly logs: BoundedRing<string>;
  readonly requests: BoundedRing<RequestRecord>;
  readonly traces: TraceRing;
  /** The provider request bodies the wire-capture sink records; empty while capture is off. */
  readonly wireCaptures: BoundedRing<WireCapture>;
  /** The per-turn outcome metadata the wire-capture arm records; empty while capture is off. */
  readonly turnOutcomes: BoundedRing<WireOutcome>;
  /** A buddy build's own trace (4442): its loop steps, workbench commands and refusals, keyed by the step ref the wire
   *  capture carries too. Written with capture on OR off — the loop's records never depend on a provider body. */
  readonly buddyTrace: BoundedRing<BuddyTraceRecord>;
}

/** The foundation sink accepts opaque metadata without importing a domain's richer event vocabulary. */
export interface MemoryLogRecord {
  readonly event: string;
  readonly [field: string]: unknown;
}
