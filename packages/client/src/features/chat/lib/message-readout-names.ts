// The metadata row's readout words, in one import-free module so a spec's node side can import them.

import type { UnpricedReason } from "@orb/contracts/inference";

/** Prefixes a cost a route's price estimated rather than the provider reported. */
export const ESTIMATED_COST_MARK = "~";

/** Names an estimated cost after its figure. */
export const ESTIMATED_COST_WORD = "estimated";

/** Why a swipe has no cost, after {@link UNPRICED_COST_LEAD}; null where the reason tells the reader nothing, as on a row
 *  written before reasons were kept. */
export const UNPRICED_COST_WORDS: Readonly<Record<UnpricedReason, string | null>> = {
  "no-price": "the route has no price",
  "count-unknown": "the provider reported no token count",
  "counts-overlap": "the provider's token counts disagree",
  "cache-read-rate-missing": "the price has no cache-read rate",
  "cache-write-rate-missing": "the price has no cache-write rate",
  "modality-split-missing": "the provider did not split the prompt by media",
  "cache-modality-split-missing": "the provider did not split the cache by media",
  "cache-modality-rate-missing": "the price has no cache-read rate for a cached medium",
  "cost-overflow": "the price is too large to sum",
  "mixed-cost-bases": "subscription and metered calls cannot be summed",
  "call-unpriced": "a call in this reply has no cost",
  "media-unpriced": "the price does not cover this media",
  "sdk-unreported": "the runtime reported no cost",
  unstated: null,
};

/** Leads the reason a swipe has no cost. */
export const UNPRICED_COST_LEAD = "No cost:";

/** One modality's share of a side of a reply's tokens ("audio 40"). */
export function modalityTokensLabel(modality: string, tokens: number): string {
  return `${modality} ${String(tokens)}`;
}
