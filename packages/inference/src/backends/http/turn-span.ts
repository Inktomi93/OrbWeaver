// The turn's span events: three events, each answering a question the span's own duration cannot.
//   • `provider.first_delta`: the time-to-first-token boundary. Everything before it is queue, prefill and network;
//     everything after is generation.
//   • `provider.finish`: the normalized stop reason and the raw upstream word beside it. A `length` finish and a `stop`
//     finish are the same shape of span and different outcomes.
//   • `provider.cache`: the hit ratio and the breakpoints that produced it. A cache write is only visible as cost; a cache
//     hit is only visible here.
//
// Attributes are scalars only (`AddSpanEvent`'s own type) and never content: a span attribute is an operator surface with
// a different retention and audience than the wire-capture ring, so prompt bytes stay off it.

import type { InferenceTurnId } from "@orb/kit/ids";
import type { AddSpanEvent, ChatResult } from "#contract";
import type { TurnCacheSpan } from "#src/contract/http.ts";
import { PROVIDER_CACHE_EVENT, PROVIDER_FINISH_EVENT, PROVIDER_FIRST_DELTA_EVENT } from "./provider-log.ts";

/** Emit the turn's timeline events. Absent `addSpanEvent` ⇒ nothing happens (no span in scope), which is the
 *  same posture every other consumer of the dep takes. `firstDeltaAt` is absent on a turn that streamed no
 *  delta at all (an empty completion, or a failure before the first token). */
export function emitTurnSpanEvents(args: {
  readonly addSpanEvent?: AddSpanEvent | undefined;
  readonly turnId: InferenceTurnId;
  readonly model: string;
  readonly startedAt: number;
  readonly firstDeltaAt: number | undefined;
  readonly turn: ChatResult;
  readonly cache: TurnCacheSpan;
}): void {
  const { addSpanEvent, turn } = args;
  if (addSpanEvent === undefined) {
    return;
  }
  const systemFingerprint = turn.systemFingerprint ?? null;
  if (args.firstDeltaAt !== undefined) {
    addSpanEvent(PROVIDER_FIRST_DELTA_EVENT, { turnId: args.turnId, model: args.model, ttftMs: args.firstDeltaAt - args.startedAt });
  }
  addSpanEvent(PROVIDER_FINISH_EVENT, {
    turnId: args.turnId,
    model: args.model,
    // The NORMALIZED member is what anything may branch on; the raw word rides beside it as opaque
    // provenance so an `other` can be debugged without a second read.
    ...(turn.finishReason === null ? {} : { finishReason: turn.finishReason }),
    ...(turn.stopReason === null ? {} : { stopReason: turn.stopReason }),
    ...(turn.toolCalls === undefined ? {} : { toolCalls: turn.toolCalls.length }),
    // The vendor's own model-mix identity for this generation — absent, never `""`, when the wire reported none,
    // so a missing attribute means "no fingerprint" and not "the field arrived empty".
    ...(systemFingerprint === null ? {} : { systemFingerprint }),
  });
  const { readTokens, writeTokens } = args.cache;
  const total = readTokens !== null && writeTokens !== null ? readTokens + writeTokens : null;
  // Emitted even at zero: "the breakpoints were placed and NOTHING hit" is the finding worth having, and an
  // absent event reads identically to a turn that never tried to cache.
  addSpanEvent(PROVIDER_CACHE_EVENT, {
    turnId: args.turnId,
    breakpointsPlaced: args.cache.breakpointsPlaced,
    ...(readTokens === null ? {} : { readTokens }),
    ...(writeTokens === null ? {} : { writeTokens }),
    ...(total === null || readTokens === null ? {} : { hitRatio: total > 0 ? readTokens / total : 0 }),
  });
}
