// The Google wire's REFUSAL fold. A GenerateContent turn can be blocked in two places: the PROMPT
// (`promptFeedback.blockReason` with `promptFeedback.safetyRatings`) or a CANDIDATE (`finishReason` is one of
// SAFETY / RECITATION / BLOCKLIST / PROHIBITED_CONTENT / SPII, with the candidate's `safetyRatings` and its
// `finishMessage`; the image kinds IMAGE_SAFETY / IMAGE_PROHIBITED_CONTENT / IMAGE_RECITATION too). The SDK already carries all of it on the `finish` part's `providerMetadata.google`
// (`@ai-sdk/google@4.0.102` dist, the stream `flush`), and nothing read it: a blocked turn arrived as an empty
// reply with `explanation: null`.
//
// THE GATE IS GOOGLE'S OWN FINISH REASON, not the SDK's normalisation of it. The SDK maps only some block reasons to
// `content-filter` (`mapGoogleFinishReason`): IMAGE_PROHIBITED_CONTENT and IMAGE_RECITATION fall to `other`, so a
// gate on the normalised reason returned those blocks as an empty answer. `GOOGLE_FINISH_VERDICTS` is total over the
// reasons Google documents for a candidate's `finishReason` and a prompt's `blockReason`, so a reason added to the
// tuple without a verdict fails `tsc`; a reason the table does not know keeps whatever the SDK made of it.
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
//   · `continuationToken` never reaches a refusal: the SDK attaches it to the finish bag only on a MAX_TOKENS or
//     CONTINUATION finish (`dist`, the flush gate). A CONTINUATION chunk is auto-resumed inside
//     `continueGoogleStream`, and a MAX_TOKENS finish is a length cut — so a blocked turn carries no token at
//     all, and the only turn that does is not a block. This package never resumes from one.
//   · `serviceTier` has no reader on this route: Google reports it on `usageMetadata.serviceTier`, but the closed
//     `VariantProviderMetadata` union (`packages/contracts/src/chat/messages.ts`) has no Google arm, so
//     `wire/provider-metadata.ts` has no arm to build and the field cannot reach `ChatResult.providerMetadata`
//     without a contracts change. A field with no destination says so in the table, never as a promise.

import { z } from "zod";
import type { ChatEvent } from "#contract";
import type { StreamDrain } from "#src/contract/v4.ts";
import { GOOGLE_KEY } from "./model.ts";

const CONTENT_FILTER = "content-filter";

/** Every finish or prompt-block reason Google documents (the generate-content API reference's `FinishReason` and
 *  `BlockReason`). */
const GOOGLE_FINISH_REASONS = [
  "FINISH_REASON_UNSPECIFIED",
  "BLOCK_REASON_UNSPECIFIED",
  "STOP",
  "MAX_TOKENS",
  "CONTINUATION",
  "SAFETY",
  "RECITATION",
  "LANGUAGE",
  "OTHER",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "MALFORMED_FUNCTION_CALL",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
  "IMAGE_OTHER",
  "NO_IMAGE",
  "IMAGE_RECITATION",
  "UNEXPECTED_TOOL_CALL",
  "TOO_MANY_TOOL_CALLS",
  "MISSING_THOUGHT_SIGNATURE",
  "MALFORMED_RESPONSE",
  "ESCALATION",
  "PUP_LIMITED_DISABLED",
] as const;
type GoogleFinishReason = (typeof GOOGLE_FINISH_REASONS)[number];
/** A reason is a block, which reads as a refusal, or says in the same breath why it is not one. */
type FinishVerdict = `block: ${string}` | `not a block: ${string}`;
const BLOCK_PREFIX = "block: ";

/** The verdict per Google finish reason. The tuple is the key set; this record is the total answer. */
const GOOGLE_FINISH_VERDICTS = {
  ["FINISH_REASON_UNSPECIFIED"]: "not a block: the vendor documents it as unused",
  ["BLOCK_REASON_UNSPECIFIED"]: "not a block: the vendor documents it as unused",
  ["STOP"]: "not a block: a natural stop",
  ["MAX_TOKENS"]: "not a block: the output cap, which the length finish already names",
  ["CONTINUATION"]: "not a block: the per-request cap, resumed by the SDK",
  ["SAFETY"]: "block: the candidate or prompt was flagged for safety",
  ["RECITATION"]: "block: the candidate was flagged for recitation",
  ["LANGUAGE"]: "block: the candidate was flagged for using an unsupported language",
  ["OTHER"]: "not a block: the vendor gives no reason, so nothing says the turn was refused",
  ["BLOCKLIST"]: "block: the content holds a forbidden term",
  ["PROHIBITED_CONTENT"]: "block: the content was prohibited",
  ["SPII"]: "block: the content may hold sensitive personal information",
  ["MALFORMED_FUNCTION_CALL"]: "not a block: a broken tool call, which the SDK reports as an error",
  ["IMAGE_SAFETY"]: "block: the generated image broke a safety rule",
  ["IMAGE_PROHIBITED_CONTENT"]: "block: the generated image held prohibited content",
  ["IMAGE_OTHER"]: "not a block: the vendor names only a miscellaneous image issue",
  ["NO_IMAGE"]: "not a block: the model produced no image, with no policy reason given",
  ["IMAGE_RECITATION"]: "block: the generated image was flagged for recitation",
  ["UNEXPECTED_TOOL_CALL"]: "not a block: a tool call with no tools enabled",
  ["TOO_MANY_TOOL_CALLS"]: "not a block: the tool-call loop ran out",
  ["MISSING_THOUGHT_SIGNATURE"]: "not a block: a request fault",
  ["MALFORMED_RESPONSE"]: "not a block: a broken response",
  ["ESCALATION"]: "block: an escalation rule filtered the request",
  ["PUP_LIMITED_DISABLED"]: "block: the account is limited or disabled under the vendor's prohibited-use policy",
} as const satisfies Record<GoogleFinishReason, FinishVerdict>;

/** The verdict for a raw reason, or `undefined` when the reason is outside the table. Walks the tuple so the index
 *  stays a literal. */
function verdictOf(raw: string | undefined): FinishVerdict | undefined {
  const found = GOOGLE_FINISH_REASONS.find((reason) => reason === raw);
  return found === undefined ? undefined : GOOGLE_FINISH_VERDICTS[found];
}

/** Whether Google blocked the turn. The vendor's own finish reason decides, and the SDK's `content-filter` still counts
 *  for a reason this table does not list yet. */
export function googleBlocked(finish: { readonly unified: string; readonly raw: string | undefined }): boolean {
  return finish.unified === CONTENT_FILTER || verdictOf(finish.raw)?.startsWith(BLOCK_PREFIX) === true;
}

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
/** A field either names its reader, or says in the same breath that it has none and why. There is no third
 *  verdict: "unread" with no reason is the promise this table exists to delete. */
type VendorVerdict = `read: ${string}` | `not read: ${string}`;

/** The verdict per field. The tuple above is the key set; this record is the total answer. */
const VENDOR_READERS = {
  promptFeedback: "read: google/refusal (the prompt's blockReason and safetyRatings)",
  blockReason: "read: google/refusal (the refusal's category)",
  safetyRatings: "read: google/refusal (the per-category verdicts)",
  finishMessage: "read: google/refusal (the vendor's own sentence)",
  groundingMetadata: "read: v4/stream (the cited sources)",
  continuationToken:
    "not read: Google's SDK attaches it to the finish bag only on a MAX_TOKENS or CONTINUATION finish, so a blocked turn never carries one; a CONTINUATION chunk is auto-resumed inside `continueGoogleStream` and a MAX_TOKENS finish is a length cut, and this reader only looks at refusals — nothing here resumes from a token",
  serviceTier:
    "not read: Google reports it on `usageMetadata.serviceTier`, but the closed `VariantProviderMetadata` union (packages/contracts/src/chat/messages.ts) has no Google arm, so `wire/provider-metadata.ts` has nothing to build and the field cannot reach `ChatResult.providerMetadata` without a contracts change",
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

/** The refusal event for a drained turn, or `null` when the turn was not blocked. The vendor's finish reason is the
 *  gate ({@link googleBlocked}). */
export function googleRefusalOf(drain: StreamDrain, model: string, at: number): RefusalEvent | null {
  if (!googleBlocked(drain.finish)) {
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
