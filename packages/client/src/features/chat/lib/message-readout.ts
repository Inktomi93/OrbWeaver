// The metadata row's per-message readouts: who stopped a reply, the server-counted number, the recorded cost and the
// modality split of the run's tokens, plus the gate for the on-demand settled-cost readout.
//
// PURE + PROP-DRIVEN, the `gen-duration.ts` precedent: these unit-test without a render, and the row stays
// a formatter over data it is handed.
//
// THE OUTCOME NOTICE WAS KILLED (owner ruling). The "cut off — length cap" badge caused confusion
// (not role-gated, an edit triggered it, unreadable on some themes) and was removed entirely.
// `messageOutcomeNotice`, `MessageOutcomeNotice` and the supporting types were deleted in the same commit.
// A stop the reader pressed is not that notice: it reads the stored abort reason, never a finish reason or an edit, and
// it is a neutral mark, not a badge about the model's output.

import type { MessageView, TurnAbortReason } from "@orb/contracts/chat";
import { estimateLabel } from "#lib";
import { modalityTokensLabel, UNPRICED_COST_LEAD, UNPRICED_COST_WORDS } from "./message-readout-names.ts";

const READER_STOP = "user" satisfies TurnAbortReason;

/** USD costs are sub-cent; four decimals keeps `$0.0023`-scale precision readable without noise. */
const COST_FRACTION_DIGITS = 4;

// A cost in dollars, as the per-message cost readout prints it.
function formatCost(usd: number): string {
  return `$${usd.toFixed(COST_FRACTION_DIGITS)}`;
}

/** The cost recorded on the shown swipe: a provider's figure as it is, an estimate from the route's price marked
 *  and named as an estimate, so a priced guess never reads as a bill. With no cost,
 *  the reason the swipe gives, after {@link UNPRICED_COST_LEAD}; null when it gives none worth stating. */
export function costLabel(message: Pick<MessageView, "costUsd" | "costProvenance" | "unpricedReason">): string | null {
  if (message.costUsd === null || message.costProvenance === "unrecorded") {
    const words = message.unpricedReason === null ? null : UNPRICED_COST_WORDS[message.unpricedReason];
    return words === null ? null : `${UNPRICED_COST_LEAD} ${words}`;
  }
  return estimateLabel(formatCost(message.costUsd), message.costProvenance === "estimated");
}

/** The provider's per-modality split of the swipe's tokens, a side at a time ("in text 120, audio 40"). Null when the
 *  provider split neither side. */
export function modalitySplitLabel(split: MessageView["modalitySplit"]): string | null {
  if (split === null) {
    return null;
  }
  const sides = [
    ["in", split.input],
    ["out", split.output],
  ] as const;
  const parts = sides.flatMap(([side, entries]) =>
    entries.length === 0 ? [] : [`${side} ${entries.map(({ modality, tokens }) => modalityTokensLabel(modality, tokens)).join(", ")}`],
  );
  return parts.length === 0 ? null : parts.join("; ");
}

/** Whether the reader's Stop ended this swipe's generation. The engine stores the abort reason that cut a kept reply as its
 *  terminal reason, and a reply continued past its stop is no longer the reply the reader stopped. */
export function readerStoppedReply(message: MessageView): boolean {
  return message.terminalReason === READER_STOP && !message.hasContinuation;
}

/** The server-counted #n of a row; null until a read numbers it, as with the rows `startChat` seeds into the cache. */
export function messageNumberLabel(message: MessageView): string | null {
  return message.position === undefined ? null : `#${message.position}`;
}
