// domain/chat/assembly/trace — the SHAPE-phase debug trace (the AssembleTrace
// philosophy: "debug metadata about what assembly did — NOT the prompt text"). Host/admin-only; answers
// "why did SHAPE produce this history + (not) place a cache breakpoint?" WITHOUT dumping RP content.
//
// THIS is the content-FREE projection safe to log / show in the inspector — counts, roles, the squash-merge
// count, and the breakpoint decision + abort reason.
//
// CONSUMER: the host/admin assembly inspector reads this on demand — `chat.getShapeTrace` re-runs
// SHAPE against the current canon (`verbs/read.ts::createGetShapeTrace`, requireHost) and returns this shape,
// rendered by the client `assembly-preview-panel`. The cross-boundary `ShapeTrace` lives in
// `@orb/contracts/chat` (the wire home); THIS builder maps the internal SHAPE stages onto it.

import type { ShapeBreakpointDecision, ShapeTrace, ShapeTraceRow } from "@orb/contracts/chat";

/** The SHAPE stage shape `buildShapeTrace` reads (structurally compatible with shape()'s `stages`). File-local:
 *  the internal builder input (the wire projection is `@orb/contracts/chat`'s `ShapeTrace`). */
interface ShapeStages {
  multiCharacter: boolean;
  stageCounts: ShapeTrace["stageCounts"];
  /** The FINAL delivered rows, already content-free (SHAPE projects them where the squash runs are in hand —
   *  a merged row's provenance is only knowable there). Passed through verbatim. */
  delivered: readonly ShapeTraceRow[];
}

/**
 * Build the content-free SHAPE trace from shape()'s stage snapshots + its breakpoint call.
 *
 * `breakpointDecision` is CARRIED, never re-derived: stage row counts cannot see why a pin moved or vanished, so
 * `shape()` returns the decision its own branch made (`assembly/shape` computeHistoryBreakpoint), and the label
 * cannot disagree with the call.
 */
export function buildShapeTrace(stages: ShapeStages, cacheBreakpointFromEnd: number | undefined, breakpointDecision: ShapeBreakpointDecision): ShapeTrace {
  return {
    multiCharacter: stages.multiCharacter,
    stageCounts: stages.stageCounts,
    squashMerges: stages.stageCounts.injected - stages.stageCounts.squashed,
    // Omit the field entirely when no breakpoint was placed (exactOptional — absent, never undefined-valued).
    ...(cacheBreakpointFromEnd !== undefined ? { cacheBreakpointFromEnd } : {}),
    breakpointDecision,
    rows: stages.delivered,
  };
}
