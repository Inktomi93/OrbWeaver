// The metadata row's readout words, in one import-free module so a spec's node side can import them.

import type { UnpricedReason } from "@orb/contracts/inference";
import type { WordCut, WordCutCounts, WordCutReason } from "@orb/contracts/word-lists";
import { WORD_CUT_REASONS } from "@orb/contracts/word-lists";

/** Why a swipe has no cost, after {@link UNPRICED_COST_LEAD}; null where the reason tells the reader nothing, as on a row
 *  written before reasons were kept. */
export const UNPRICED_COST_WORDS: Readonly<Record<UnpricedReason, string | null>> = {
  "no-price": "the route has no price",
  "count-unknown": "the provider reported no token count",
  "counts-overlap": "the provider's token counts disagree",
  "fast-rate-missing": "the price has no fast-mode rate",
  "cache-read-rate-missing": "the price has no cache-read rate",
  "cache-write-rate-missing": "the price has no cache-write rate",
  "cache-write-1h-rate-missing": "the price has no one-hour cache-write rate",
  "modality-split-missing": "the provider did not split the prompt by media",
  "cache-modality-split-missing": "the provider did not split the cache by media",
  "cache-modality-rate-missing": "the price has no cache-read rate for a cached medium",
  "cost-overflow": "the price is too large to sum",
  "mixed-cost-bases": "subscription and metered calls cannot be summed",
  "call-unpriced": "a call in this reply was not priced",
  "media-unpriced": "the price does not cover this media",
  "sdk-unreported": "the runtime reported no cost",
  unstated: null,
};

/** Leads the reason a swipe has no cost: the cost is unknown, never zero. */
export const UNPRICED_COST_LEAD = "Cost unknown:";

/** One modality's share of a side of a reply's tokens ("audio 40"). */
export function modalityTokensLabel(modality: string, tokens: number): string {
  return `${modality} ${String(tokens)}`;
}

/** What the response id's copy control copies, as the tail of its name. */
export const MESSAGE_RESPONSE_ID_COPY_SUBJECT = "the provider response id";
/** The manual-copy field's name, when a copy failed and the id shows in a field. */
export const MESSAGE_RESPONSE_ID_FIELD_NAME = "Provider response id";

/** The response id as the metadata row prints it. */
export function messageResponseIdLabel(responseId: string): string {
  return `Response ${responseId}`;
}

/** What a request id's copy control copies, as the tail of its name. */
export const MESSAGE_REQUEST_ID_COPY_SUBJECT = "the provider request id";
/** The manual-copy field's name for a request id, when a copy failed. */
export const MESSAGE_REQUEST_ID_FIELD_NAME = "Provider request id";

/** A request id as the metadata row prints it. */
export function messageRequestIdLabel(requestId: string): string {
  return `Request ${requestId}`;
}

// How each cut reason reads, singular and plural.
const WORD_CUT_NOUNS: Readonly<Record<WordCutReason, readonly [string, string]>> = {
  ban: ["banned phrase", "banned phrases"],
  push: ["pushed-down phrase", "pushed-down phrases"],
};

/** The metadata row's count of the phrases the phrase ban cut from a reply: "2 banned phrases cut, 1 pushed-down phrase
 *  cut". Null when it cut none. */
export function messageWordCutsLabel(counts: WordCutCounts | undefined): string | null {
  if (counts === undefined) {
    return null;
  }
  const parts = WORD_CUT_REASONS.flatMap((reason) => {
    const count = counts[reason];
    const [one, many] = WORD_CUT_NOUNS[reason];
    return count === 0 ? [] : [`${String(count)} ${count === 1 ? one : many} cut`];
  });
  return parts.length === 0 ? null : parts.join(", ");
}

/** One cut in the host's wire record: the listed phrase, then why it was cut. */
export function wordCutLine(cut: WordCut): string {
  return `${cut.phrase} (${WORD_CUT_NOUNS[cut.reason][0]})`;
}
