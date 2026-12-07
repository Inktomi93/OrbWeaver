// A route's token price: the one schema the catalog, a declared connection leaf and a stored cost breakdown parse.
// Apart from usage so a route's features can state a price without importing the usage leg, which names its route.

import { MS_PER_DAY, MS_PER_MINUTE } from "@orb/kit/time";
import { z } from "zod";
import { modalitySchema } from "./modalities.ts";

const usd = z.number().nonnegative();

/** The rates one input modality is charged at apart from the base rates; a modality the price does not name pays the
 *  base rates. A cache read of the modality pays its own cache rate, so a price that bills a modality apart needs one
 *  before a cached turn carrying that modality can be priced. */
const modalityRateSchema = z.strictObject({ inputPerMTok: usd, cacheReadPerMTok: usd.optional() });

const priceRates = {
  inputPerMTok: usd,
  outputPerMTok: usd,
  cacheReadPerMTok: usd.optional(),
  /** The default (five-minute) cache-write rate, and the rate of a write sent with no retention. */
  cacheWritePerMTok: usd.optional(),
  /** The rate of a cache write sent with the long lifetime, on a vendor that bills it apart: Anthropic's one-hour marker,
   *  OpenAI's 12-hour breakpoint. */
  cacheWrite1hPerMTok: usd.optional(),
  /** The rate of the reasoning share of the output tokens, on a vendor that bills it apart from the output rate. */
  reasoningPerMTok: usd.optional(),
  /** A flat fee each request pays beside its token rates; on a rerank route, the fee per search unit. */
  perRequestUsd: usd.optional(),
  inputByModality: z.partialRecord(modalitySchema, modalityRateSchema).optional(),
};

/** The rates a request longer than `minPromptTokens` is charged at, for the whole request. A vendor states the
 *  threshold as a prompt length strictly above it, counting every input token, cache reads and writes included. */
const pricingTierSchema = z.strictObject({ minPromptTokens: z.int().positive(), ...priceRates });
const pricingTiersSchema = z.array(pricingTierSchema).min(1);

/** A price in force from `from` on, a calendar date read as UTC midnight. It restates the rates and prompt tiers a
 *  vendor re-prices, whole, so a step never inherits a rate or a tier from the price it replaces. It states no `windows`,
 *  so the base price's windows apply only before the first step. It states no `fast` or `regionMultipliers`: those are
 *  the base price's account of how a call ran, and they apply over whatever rates are in force. The order is step, then
 *  an open window, then the prompt tier; fast mode then replaces the rates it states, and a region's factor scales every
 *  token rate last. */
const priceStepSchema = z.strictObject({ from: z.iso.date(), ...priceRates, tiers: pricingTiersSchema.optional() });

/** The UTC weekdays, in the vendors' own spelling, Sunday first as `Date.prototype.getUTCDay` numbers them. */
export const PRICE_WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export type PriceWeekday = (typeof PRICE_WEEKDAYS)[number];

const MINUTES_PER_DAY = MS_PER_DAY / MS_PER_MINUTE;

/** The rates a request pays while a daily UTC window is open: from `startMinute` (inclusive) to `endMinute` (exclusive),
 *  in minutes after UTC midnight, on `days` or every day. An end at or before the start runs past midnight, so equal
 *  ends cover the whole day. The day is the request instant's own. */
const priceWindowSchema = z.strictObject({
  startMinute: z
    .int()
    .min(0)
    .max(MINUTES_PER_DAY - 1),
  endMinute: z.int().min(0).max(MINUTES_PER_DAY),
  days: z.array(z.enum(PRICE_WEEKDAYS)).min(1).optional(),
  ...priceRates,
});

/** One route's price. `tiers` are the prompt-length steps a vendor charges more at; a price with none is flat. `windows`
 *  are the hours of the week a vendor charges other rates in. `datedSteps` are the prices a vendor has announced from a
 *  date on; before the first one the base price holds.
 *  The same schema is the stored parser for `message_variants.cost_details.pricing` and the connection's declared leaf. */
export const tokenPricingSchema = z.strictObject({
  ...priceRates,
  tiers: pricingTiersSchema.optional(),
  windows: z.array(priceWindowSchema).min(1).optional(),
  datedSteps: z.array(priceStepSchema).min(1).optional(),
  /** The rates a turn the vendor ran in fast mode pays instead of the rates its prompt length applies. A rate it omits
   *  keeps the applied one. */
  fast: z.strictObject(priceRates).optional(),
  /** The factor every token rate is multiplied by for a turn the vendor pinned to a region, by the vendor's own region
   *  name. A region it does not name pays the plain rates. */
  regionMultipliers: z.record(z.string().min(1), z.number().positive()).optional(),
});
export type TokenPricing = z.infer<typeof tokenPricingSchema>;

/** The rates one request is charged at. */
export type PriceRates = Omit<TokenPricing, "tiers" | "windows" | "datedSteps" | "fast" | "regionMultipliers">;
