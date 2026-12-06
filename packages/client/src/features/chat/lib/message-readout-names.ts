// The metadata row's readout words, in one import-free module so a spec's node side can import them.

import type { UnpricedReason } from "@orb/contracts/inference";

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
