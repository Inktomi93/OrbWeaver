// domain/buddy/trace — the build trace (4442): ONE build's loop steps and compactions, its workbench commands, every
// refusal it met (the host's and the closing write's), the plugin guest calls the sandbox refused, and the frame its
// bash child ended on, joined with the provider request each step sent and the reply it got (4443). The ring is
// process-wide and owner-read.
//
// THE HATCH ARM (4505): the same ring carries the fires a user's own hatch raised, each naming the hatch-written asset
// it came from. That read is the HATCH's owner, not the instance owner — a hatch is any user's act, and the record
// names their own asset — so it filters on `ownerUserId` instead of a workload id and joins no steps.
//
// WHY THE JOIN LIVES HERE: the rings are observability's (foundation), but what a step, a command and a refusal MEAN is
// the buddy's. This module reads foundation rings downward, which is the tier order; nothing upward moves.
//
// EVERY NODE IS CAPPED, AND AN ABSENCE IS NAMED. The ring holds 1024 records, one read returns at most
// BUDDY_TRACE_READ_MAX, and a build's wire entries share the 256-slot capture ring with every chat turn. A build longer
// than the caps reads the newest records it still has: a step whose request the ring no longer holds answers
// `not-captured`, the same honest arm a stack running with `WIRE_CAPTURE` off answers.

import type {
  BuddyBuildTraceRecord,
  BuddyCommandRecord,
  BuddyCompactionRecord,
  BuddyFrameRecord,
  BuddyGuestRecord,
  BuddyHatchFireRecord,
  BuddyHatchTraceRead,
  BuddyRefusalRecord,
  BuddyStepOutcome,
  BuddyStepRecord,
  BuddyStepTrace,
  BuddyTraceInput,
  BuddyTraceRead,
  BuddyTraceRecord,
} from "@orb/contracts/buddy";
import { BUDDY_TRACE_READ_DEFAULT } from "@orb/contracts/buddy";
import type { WireCapture } from "@orb/contracts/debug";
import type { BuddyStepRef } from "@orb/contracts/inference";
import type { BoundedRing } from "@orb/kit/bounded-ring";
import type { WorkloadId } from "@orb/kit/ids";
import type { ObservabilityRings, WireOutcome } from "#foundation/observability";
import type { BuddyHatchTraceReadInput, BuddyTraceRecordInput } from "./contract/trace.ts";

/** The rings one build read joins: the trace itself, plus the wire request and reply arms keyed by the same step ref. */
export type BuddyTraceRings = Pick<ObservabilityRings, "buddyTrace" | "wireCaptures" | "turnOutcomes">;

/** Append ONE record, stamped with the caller's clock. Ungated: a build's trace is wanted with the wire capture off,
 *  which is the arm that proves the loop's own records exist with no provider body beside them. */
export function recordBuddyTrace(ring: BoundedRing<BuddyTraceRecord>, at: number, record: BuddyTraceRecordInput): void {
  // The spread comes first so a hand-built row can never override the stamp. A refusal's, a guest refusal's and a
  // child's ending's detail are the only open-ended strings here; the sink bounds them once rather than trusting
  // every call site to.
  switch (record.kind) {
    case "step":
    case "compaction":
    case "command":
    case "hatch-fire":
      ring.push({ ...record, at });
      return;
    case "refusal":
    case "guest":
      ring.push({ ...record, at, detail: cappedDetail(record.detail) });
      return;
    case "frame":
      ring.push({ ...record, at, detail: record.detail === null ? null : cappedDetail(record.detail) });
  }
}

/** A ring row is metadata, not a log line: the details are the only open-ended strings the domain writes, so the sink
 *  bounds them once rather than trusting every call site to. */
const TRACE_DETAIL_MAX = 2000;

function cappedDetail(detail: string): string {
  return detail.length > TRACE_DETAIL_MAX ? `${detail.slice(0, TRACE_DETAIL_MAX)}…` : detail;
}

/** One build's own rows, newest first, capped at `limit`. A `hatch-fire` names no build (4505), so a build read never
 *  joins it — the ring carries both kinds for two different owner reads. */
function recordsOf(ring: BoundedRing<BuddyTraceRecord>, runId: WorkloadId, limit: number): BuddyBuildTraceRecord[] {
  const records: BuddyBuildTraceRecord[] = [];
  for (const record of ring.newestFirst()) {
    if (record.kind === "hatch-fire" || record.step.runId !== runId) {
      continue;
    }
    records.push(record);
    if (records.length >= limit) {
      break;
    }
  }
  return records;
}

/** The newest row per step, for the ring rows that carry this build's ref. A retried turn leaves several rows for one
 *  step; the newest is the attempt whose request the provider answered and whose reply the outcome row holds. */
function newestByStep<T extends { readonly buddyStep?: BuddyStepRef | undefined }>(ring: BoundedRing<T>, runId: WorkloadId): Map<number, T> {
  const rows = new Map<number, T>();
  for (const row of ring.newestFirst()) {
    const step = row.buddyStep;
    if (step === undefined || step.runId !== runId || rows.has(step.step)) {
      continue;
    }
    rows.set(step.step, row);
  }
  return rows;
}

/** The wire arms keyed by step, as one read found them. */
interface StepWire {
  readonly requests: ReadonlyMap<number, WireCapture>;
  readonly outcomes: ReadonlyMap<number, WireOutcome>;
}

/** One step as the read shows it: its own record, the compactions that ran for it, its commands, refusals and refused
 *  guest calls in the order they happened, its child's ending frame, and the request and reply arms keyed by the same
 *  ref. */
function stepTraceOf(records: readonly BuddyBuildTraceRecord[], wire: StepWire, runId: WorkloadId, step: number): BuddyStepTrace {
  // `records` is newest-first, so a filter keeps that order and the first match is the newest record.
  const own = records.filter((record) => record.step.step === step);
  const capture = wire.requests.get(step);
  const outcome = wire.outcomes.get(step);
  return {
    step: { runId, step },
    record: own.find((record): record is BuddyStepRecord => record.kind === "step") ?? null,
    // Oldest-first, so a step's events read in the order they happened. `filter` is already a copy.
    compactions: own.filter((record): record is BuddyCompactionRecord => record.kind === "compaction").reverse(),
    commands: own.filter((record): record is BuddyCommandRecord => record.kind === "command").reverse(),
    refusals: own.filter((record): record is BuddyRefusalRecord => record.kind === "refusal").reverse(),
    guests: own.filter((record): record is BuddyGuestRecord => record.kind === "guest").reverse(),
    frames: own.filter((record): record is BuddyFrameRecord => record.kind === "frame").reverse(),
    request: capture === undefined ? { kind: "not-captured" } : { kind: "captured", capture },
    outcome: outcome === undefined ? null : projectOutcome(outcome),
  };
}

/** One build's records, newest first, plus each step the records or wire entries name, ascending by step. */
export function readBuddyTrace(rings: BuddyTraceRings, input: BuddyTraceInput): BuddyTraceRead {
  const runId = input.workloadId;
  const records = recordsOf(rings.buddyTrace, runId, input.limit ?? BUDDY_TRACE_READ_DEFAULT);
  const wire: StepWire = { requests: newestByStep(rings.wireCaptures, runId), outcomes: newestByStep(rings.turnOutcomes, runId) };
  const numbers = new Set<number>([...records.map((record) => record.step.step), ...wire.requests.keys(), ...wire.outcomes.keys()]);
  const steps = [...numbers].sort((left, right) => left - right).map((step) => stepTraceOf(records, wire, runId, step));
  return { runId, records, steps };
}

/** One hatch owner's fires, newest first, capped at `limit`. The ring is process-wide, so the owner filter IS the
 *  scope: a caller never reads a record another user's hatch raised (4505). */
export function readHatchTrace(rings: Pick<BuddyTraceRings, "buddyTrace">, input: BuddyHatchTraceReadInput): BuddyHatchTraceRead {
  const limit = input.limit ?? BUDDY_TRACE_READ_DEFAULT;
  const records: BuddyHatchFireRecord[] = [];
  for (const record of rings.buddyTrace.newestFirst()) {
    if (record.kind !== "hatch-fire" || record.ownerUserId !== input.ownerUserId) {
      continue;
    }
    records.push(record);
    if (records.length >= limit) {
      break;
    }
  }
  return { records };
}

/** The outcome row as the step read shows it: a projection, because `WireOutcome` carries the runner's event union,
 *  which lives below `@orb/contracts` and cannot cross the wire. */
function projectOutcome(outcome: WireOutcome): BuddyStepOutcome {
  return {
    at: outcome.at,
    model: outcome.model,
    disposition: outcome.disposition,
    finishReason: outcome.finishReason,
    stopReason: outcome.stopReason,
    terminalReason: outcome.terminalReason,
    contentChars: outcome.contentChars,
    reasoningChars: outcome.reasoningChars,
    reasoningEffort: outcome.reasoningEffort,
    tokensOut: outcome.tokensOut,
    maxOutputTokens: outcome.maxOutputTokens,
    modelCalls: outcome.modelCalls,
    toolCalls: outcome.toolCalls.map((call) => ({ name: call.name, args: call.args })),
    warnings: outcome.warnings.map((warning) => ({ code: warning.code, message: warning.message })),
  };
}
