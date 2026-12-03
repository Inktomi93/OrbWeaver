// domain/buddy/substrate/side-turn — the ONE structured side turn in the buddy domain (D79). A side turn is a
// schema-constrained call the familiar makes beside its main work: a soul at the hatch, a fact extraction, a reaction
// line, an identity lock. Chat reads the same mechanics through `runStructuredTurn` in its arbiter; this is the buddy's
// one door to them, so the prompt-and-correction shape and the bounded retry are spelled once.
//
// The caller owns what makes its turn its own: the request its connection sends (a chat turn or a role client), the
// prompt, the payload schema, and the recovery policy its caller applies to a refusal. This door owns the rest: the
// retry's trace name, the validation issues appended to the retry's prompt, and the usage every attempt that answered
// spent.

import type { SummarizeResultItem } from "@orb/contracts/providers";
import { runStructuredTurn } from "@orb/inference";
import type { z } from "zod";
import type { StructuredLane } from "#foundation/observability";
import { traceStructuredRetry } from "#foundation/observability";
import type { BuddyStepUsage } from "../contract/loop.ts";
import { addUsage, NO_USAGE } from "./connection.ts";

/** What one attempt of a side turn answered, and what it spent. A role client's structured item reports both; a chat
 *  turn reports both. */
export interface SideTurnReply {
  readonly text: string;
  readonly usage: BuddyStepUsage;
}

/** The reply one item answered. A structured batch's items are index-aligned with the inputs it was asked, so the
 *  one-input call a side turn sends answers exactly one; a result with none is the role client breaking that
 *  contract, and the turn fails on it instead of handing the schema an empty reply. */
export function sideTurnReplyOf(items: readonly SummarizeResultItem[]): SideTurnReply {
  const [item] = items;
  if (item === undefined) {
    throw new Error("the structured role client answered no item for a one-item call");
  }
  return { text: item.text, usage: item.usage };
}

/** A side turn as it ended. `usage` is what every attempt spent, `ok` or not, so the caller charges an attempt that
 *  answered and never validated. `error` is whatever ended it: a {@link StructuredOutputError} for a reply no attempt
 *  could parse, or the provider's own failure. */
export type SideTurn<T> =
  | { readonly ok: true; readonly payload: T; readonly usage: BuddyStepUsage }
  | { readonly ok: false; readonly error: unknown; readonly usage: BuddyStepUsage };

/** What a side turn asks for: where its retry is traced, how its payload is validated, and the first attempt's prompt. */
export interface SideTurnRequest<T> {
  readonly traceName: StructuredLane;
  readonly payloadSchema: z.ZodType<T>;
  readonly prompt: string;
}

/**
 * Run one structured side turn: the first attempt, and on a reply that does not validate, ONE bounded retry carrying the
 * issues. `attempt` runs the caller's own request for a prompt; the door appends the correction the retry needs and
 * sums what each attempt spent. A refusal or a provider failure comes back as data, not a throw, so the caller applies
 * its own recovery (a canned soul, no facts, a pool line, a refused hatch) in one place.
 */
export async function runSideTurn<T>(request: SideTurnRequest<T>, attempt: (prompt: string) => Promise<SideTurnReply>): Promise<SideTurn<T>> {
  let usage = NO_USAGE;
  try {
    const payload = await runStructuredTurn({
      payloadSchema: request.payloadSchema,
      onRetry: traceStructuredRetry(request.traceName),
      run: async (correction) => {
        const reply = await attempt(correction === undefined ? request.prompt : `${request.prompt}\n\n${correction}`);
        usage = addUsage(usage, reply.usage);
        return reply.text;
      },
    });
    return { ok: true, payload, usage };
  } catch (error) {
    return { ok: false, error, usage };
  }
}
