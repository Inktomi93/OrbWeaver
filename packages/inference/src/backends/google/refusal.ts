// The Google wire's refusal fold. A GenerateContent turn can be blocked in two places: the prompt
// (`promptFeedback.blockReason` with `promptFeedback.safetyRatings`) or a candidate (`finishReason` is one of
// SAFETY / RECITATION / BLOCKLIST / PROHIBITED_CONTENT / SPII, with the candidate's `safetyRatings` and its
// `finishMessage`; the image kinds IMAGE_SAFETY / IMAGE_PROHIBITED_CONTENT / IMAGE_RECITATION too). The SDK carries all
// of it on the `finish` part's `providerMetadata.google`.
//
// THE GATE IS GOOGLE'S OWN FINISH REASON, not the SDK's normalisation of it. The SDK maps only some block reasons to
// `content-filter`: IMAGE_PROHIBITED_CONTENT and IMAGE_RECITATION fall to `other`, so a gate on the normalised reason
// would return those blocks as an empty answer. `GOOGLE_FINISH_VERDICTS` is total over the reasons Google documents for a
// candidate's `finishReason` and a prompt's `blockReason`, so a reason added to the tuple without a verdict fails
// `tsc`; a reason the table does not know keeps whatever the SDK made of it.
//
// The refusal lands on the `refusal` ChatEvent the anthropic-messages and agent-sdk wires also emit, so a consumer reads
// one shape. What Google reports beside a reply, and who reads each field, is the `google` table in
// `packages/inference/src/backends/wire/vendor-metadata-witness.ts`; this file is the reader its `google/refusal`
// verdicts name.

import type { GoogleProviderMetadata } from "@ai-sdk/google";
import { z } from "zod";
import { quotedText, scrubbedText } from "#backends/http";
import type { StreamDrain } from "#backends/wire";
import { fieldsReadBy, METADATA_READER, VENDOR_METADATA_WITNESS } from "#backends/wire";
import type { ProviderScrubSet, RefusalEvent } from "#contract";
import { CONTENT_FILTER_FINISH, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";

// Every finish or prompt-block reason Google documents (the generate-content API reference's `FinishReason` and
// `BlockReason`).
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
// A reason is a block, which reads as a refusal, or says why it is not one.
interface FinishVerdict {
  readonly block: boolean;
  readonly why: string;
}

// The verdict per Google finish reason. The tuple is the key set; this record is the total answer.
const GOOGLE_FINISH_VERDICTS = {
  ["FINISH_REASON_UNSPECIFIED"]: { block: false, why: "the vendor documents it as unused" },
  ["BLOCK_REASON_UNSPECIFIED"]: { block: false, why: "the vendor documents it as unused" },
  ["STOP"]: { block: false, why: "a natural stop" },
  ["MAX_TOKENS"]: { block: false, why: "the output cap, which the length finish already names" },
  ["CONTINUATION"]: { block: false, why: "the per-request cap, resumed by the SDK" },
  ["SAFETY"]: { block: true, why: "the candidate or prompt was flagged for safety" },
  ["RECITATION"]: { block: true, why: "the candidate was flagged for recitation" },
  ["LANGUAGE"]: { block: true, why: "the candidate was flagged for using an unsupported language" },
  ["OTHER"]: { block: false, why: "the vendor gives no reason, so nothing says the turn was refused" },
  ["BLOCKLIST"]: { block: true, why: "the content holds a forbidden term" },
  ["PROHIBITED_CONTENT"]: { block: true, why: "the content was prohibited" },
  ["SPII"]: { block: true, why: "the content may hold sensitive personal information" },
  ["MALFORMED_FUNCTION_CALL"]: { block: false, why: "a broken tool call, which the SDK reports as an error" },
  ["IMAGE_SAFETY"]: { block: true, why: "the generated image broke a safety rule" },
  ["IMAGE_PROHIBITED_CONTENT"]: { block: true, why: "the generated image held prohibited content" },
  ["IMAGE_OTHER"]: { block: false, why: "the vendor names only a miscellaneous image issue" },
  ["NO_IMAGE"]: { block: false, why: "the model produced no image, with no policy reason given" },
  ["IMAGE_RECITATION"]: { block: true, why: "the generated image was flagged for recitation" },
  ["UNEXPECTED_TOOL_CALL"]: { block: false, why: "a tool call with no tools enabled" },
  ["TOO_MANY_TOOL_CALLS"]: { block: false, why: "the tool-call loop ran out" },
  ["MISSING_THOUGHT_SIGNATURE"]: { block: false, why: "a request fault" },
  ["MALFORMED_RESPONSE"]: { block: false, why: "a broken response" },
  ["ESCALATION"]: { block: true, why: "an escalation rule filtered the request" },
  ["PUP_LIMITED_DISABLED"]: { block: true, why: "the account is limited or disabled under the vendor's prohibited-use policy" },
} as const satisfies Record<GoogleFinishReason, FinishVerdict>;

// The verdict for a raw reason, or `undefined` when the reason is outside the table. Walks the tuple so the index
// stays a literal.
function verdictOf(raw: string | undefined): FinishVerdict | undefined {
  const found = GOOGLE_FINISH_REASONS.find((reason) => reason === raw);
  return found === undefined ? undefined : GOOGLE_FINISH_VERDICTS[found];
}

/** Whether Google blocked the turn. The vendor's own finish reason decides, and the SDK's `content-filter` still counts
 *  for a reason this table does not list yet. */
export function googleBlocked(finish: Pick<StreamDrain["finish"], "unified" | "raw">): boolean {
  return finish.unified === CONTENT_FILTER_FINISH || verdictOf(finish.raw)?.block === true;
}

type ReadMetadata = Pick<GoogleProviderMetadata, "promptFeedback" | "safetyRatings" | "finishMessage">;
type SafetyRating = NonNullable<GoogleProviderMetadata["safetyRatings"]>[number];
type PromptFeedback = NonNullable<GoogleProviderMetadata["promptFeedback"]>;

// Each shape's keys are bound to the SDK type and the bag's output to its `Pick`, so a field the SDK renames or retypes
// fails `tsc`. An absent field reads as the `null` the SDK writes for it.
const safetyRatingSchema = z
  .object({ category: z.string().optional(), probability: z.string().optional(), blocked: z.boolean().optional() } satisfies Partial<
    Record<keyof SafetyRating, z.ZodType>
  >)
  .strip();
const googleVendorSchema = z
  .object({
    promptFeedback: z
      .object({ blockReason: z.string().nullish(), safetyRatings: z.array(safetyRatingSchema).nullish() } satisfies Partial<
        Record<keyof PromptFeedback, z.ZodType>
      >)
      .strip()
      .nullable()
      .default(null),
    safetyRatings: z.array(safetyRatingSchema).nullable().default(null),
    finishMessage: z.string().nullable().default(null),
  } satisfies Record<keyof ReadMetadata, z.ZodType>)
  .strip() satisfies z.ZodType<ReadMetadata>;

interface GoogleVendorFacts {
  readonly blockReason: string | undefined;
  readonly safetyRatings: readonly z.infer<typeof safetyRatingSchema>[];
  readonly finishMessage: string | undefined;
}

function nonBlank(value: string | null | undefined): string | undefined {
  return value === null || value === undefined || value === "" ? undefined : value;
}

// The vendor's facts off the finish part's bag. A bag that stops parsing contributes no facts, never a fault:
// the finish reason still names the refusal.
function vendorFactsOf(drain: StreamDrain): GoogleVendorFacts {
  const parsed = googleVendorSchema.safeParse(drain.providerMetadata?.[PROVIDER_OPTIONS_KEY.google]);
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

// The refusal's words: the vendor's own, then the table's reason when the finish blocks. A reason outside the table has no
// verdict and adds none, and a verdict that is no block adds none: the SDK can still file such a turn as a content
// filter. The inspection list is built from the reader table, so the sentence cannot drift from what this file actually
// reads.
function explanationOf(facts: GoogleVendorFacts, verdict: FinishVerdict | undefined): string {
  const vendorWords = [
    ...(facts.finishMessage === undefined ? [] : [facts.finishMessage]),
    ...(facts.safetyRatings.length === 0 ? [] : [`safety: ${facts.safetyRatings.map(ratingWords).join(", ")}`]),
  ];
  const inspected = fieldsReadBy(VENDOR_METADATA_WITNESS.google, METADATA_READER.googleRefusal);
  const stated = vendorWords.length > 0 ? vendorWords : [`the provider gave no block words (${inspected.join(", ")} inspected)`];
  return [...stated, ...(verdict?.block === true ? [verdict.why] : [])].join("; ");
}

/** The refusal event for a drained turn, or `null` when the turn was not blocked. The vendor's finish reason is the
 *  gate ({@link googleBlocked}). */
export function googleRefusalOf(drain: StreamDrain, model: string, at: number, secrets: ProviderScrubSet): RefusalEvent | null {
  if (!googleBlocked(drain.finish)) {
    return null;
  }
  const facts = vendorFactsOf(drain);
  return {
    kind: "refusal",
    at,
    model: scrubbedText(model, secrets),
    category: scrubbedText(facts.blockReason ?? drain.finish.raw ?? drain.finish.unified, secrets),
    explanation: quotedText(explanationOf(facts, verdictOf(drain.finish.raw)), secrets),
    retried: false,
    fallbackModel: null,
  };
}
