// The Google wire's REFUSAL fold. A GenerateContent turn can be blocked in two places: the PROMPT
// (`promptFeedback.blockReason` with `promptFeedback.safetyRatings`) or a CANDIDATE (`finishReason` is one of
// SAFETY / RECITATION / BLOCKLIST / PROHIBITED_CONTENT / SPII, with the candidate's `safetyRatings` and its
// `finishMessage`). The SDK already carries all of it on the `finish` part's `providerMetadata.google`
// (`@ai-sdk/google@4.0.102` dist, the stream `flush`), and nothing read it: a blocked turn arrived as an empty
// reply with `explanation: null`.
//
// This file is the reader. It lands the refusal on the EXISTING `refusal` ChatEvent — the same member the
// anthropic-messages and agent-sdk wires emit — so the turn record (`provider-bridge.ts` `outOfBandChunks` →
// `captureTurnOutcome`) and the room notice key off one shape.
//
// THE FIELD TABLE. `VENDOR_READERS` is the plan's "what a vendor reports → who reads it", total over the fields
// this route knows the vendor reports, so a field with no reader says so in one place instead of sitting as a
// promise:
//   · `groundingMetadata` is read UPSTREAM — the SDK's `extractSources` turns its `groundingChunks` into
//     `source` parts, which the V4 fold lands on `ChatResult.sources`.
//   · `continuationToken` is unreachable on a refusal: the SDK attaches it to the finish bag only when the
//     finish reason is MAX_TOKENS or CONTINUATION (`dist`, the flush gate), and a CONTINUATION chunk is
//     auto-resumed inside `continueGoogleStream` — a length cut, never a block.
//   · `serviceTier` is billing metadata, and the Google bag has no arm in `wire/provider-metadata.ts`, so it
//     cannot reach `ChatResult.providerMetadata` from this lane; it is not a refusal's reason.

import { z } from "zod";
import type { ChatEvent } from "#contract";
import type { StreamDrain } from "#src/contract/v4.ts";
import { GOOGLE_KEY } from "./model.ts";

const CONTENT_FILTER = "content-filter";

const safetyRatingSchema = z.object({ category: z.string().optional(), probability: z.string().optional(), blocked: z.boolean().optional() }).strip();
const googleVendorSchema = z
  .object({
    promptFeedback: z
      .object({ blockReason: z.string().nullish(), safetyRatings: z.array(safetyRatingSchema).nullish() })
      .strip()
      .nullish(),
    safetyRatings: z.array(safetyRatingSchema).nullish(),
    finishMessage: z.string().nullish(),
  })
  .strip();

/** Every Google metadata field this package knows the vendor reports, and the reader each one has. Total over the
 *  tuple, so a field added without a verdict fails `tsc`. */
const VENDOR_FIELDS = ["promptFeedback", "blockReason", "safetyRatings", "finishMessage", "groundingMetadata", "continuationToken", "serviceTier"] as const;
type VendorField = (typeof VENDOR_FIELDS)[number];
type VendorVerdict = `read: ${string}` | `unread: ${string}`;

const VENDOR_READERS = {
  promptFeedback: "read: google/refusal (the prompt's blockReason and safetyRatings)",
  blockReason: "read: google/refusal (the refusal's category)",
  safetyRatings: "read: google/refusal (the per-category verdicts)",
  finishMessage: "read: google/refusal (the vendor's own sentence)",
  groundingMetadata: "read: v4/stream (the cited sources)",
  continuationToken: "unread: attached only on a MAX_TOKENS/CONTINUATION finish, which is a length cut, not a refusal",
  serviceTier: "unread: billing metadata with no Google arm in the provider-metadata map",
} as const satisfies Record<VendorField, VendorVerdict>;

type RefusalEvent = Extract<ChatEvent, { readonly kind: "refusal" }>;

interface GoogleVendorFacts {
  readonly blockReason: string | undefined;
  readonly safetyRatings: readonly z.infer<typeof safetyRatingSchema>[];
  readonly finishMessage: string | undefined;
}

function nonBlank(value: string | null | undefined): string | undefined {
  return value === null || value === undefined || value === "" ? undefined : value;
}

/** The vendor's facts off the finish part's bag. A bag that stops parsing contributes no facts, never a fault:
 *  the finish reason still names the refusal. */
function vendorFactsOf(drain: StreamDrain): GoogleVendorFacts {
  const parsed = googleVendorSchema.safeParse(drain.providerMetadata?.[GOOGLE_KEY]);
  const bag = parsed.success ? parsed.data : undefined;
  return {
    blockReason: nonBlank(bag?.promptFeedback?.blockReason),
    // A PROMPT block carries its ratings on the feedback; a CANDIDATE block carries them on the candidate.
    safetyRatings: bag?.promptFeedback?.safetyRatings ?? bag?.safetyRatings ?? [],
    finishMessage: nonBlank(bag?.finishMessage),
  };
}

function ratingWords(rating: z.infer<typeof safetyRatingSchema>): string {
  const category = rating.category ?? "unknown category";
  const probability = rating.probability ?? "unknown probability";
  return rating.blocked === true ? `${category}:${probability} (blocked)` : `${category}:${probability}`;
}

/** The vendor's words for the refusal, or `null` when it gave none. The inspection list is built from the reader
 *  table, so the sentence cannot drift from what this file actually reads. */
function explanationOf(facts: GoogleVendorFacts): string | null {
  const words = [
    ...(facts.finishMessage === undefined ? [] : [facts.finishMessage]),
    ...(facts.safetyRatings.length === 0 ? [] : [`safety: ${facts.safetyRatings.map(ratingWords).join(", ")}`]),
  ];
  if (words.length > 0) {
    return words.join("; ");
  }
  const inspected = VENDOR_FIELDS.filter((field) => VENDOR_READERS[field].startsWith("read:"));
  return `the provider gave no block words (${inspected.join(", ")} inspected)`;
}

/** The refusal event for a drained turn, or `null` when the turn was not blocked. The FINISH REASON is the gate:
 *  the SDK normalizes every prompt block reason, and every candidate block reason it maps, to `content-filter`. */
export function googleRefusalOf(drain: StreamDrain, model: string, at: number): RefusalEvent | null {
  if (drain.finish.unified !== CONTENT_FILTER) {
    return null;
  }
  const facts = vendorFactsOf(drain);
  return {
    kind: "refusal",
    at,
    model,
    category: facts.blockReason ?? drain.finish.raw ?? drain.finish.unified,
    explanation: explanationOf(facts),
    retried: false,
    fallbackModel: null,
  };
}
