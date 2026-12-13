// The direct wire's classifier-block fold. A safety block is a 200 with the V4 finish `content-filter` and, when the API
// attaches one, `providerMetadata.anthropic.stopDetails` (a category and a human explanation, mapped by the SDK). When
// the request body names `fallbacks` the API may have retried server-side, which `usage.iterations` records as a
// `fallback_message` entry with the model that answered. Only the user's own body sends `fallbacks`, as a passed-through
// extra. All of it lands on the `refusal` ChatEvent the agent-sdk wire also emits from its `model_refusal_*` frames, so a
// consumer reads one shape.
// Branch on the finish reason, never on `stop_details` presence: the API may refuse with no details at all.

import type { AnthropicMessageMetadata, AnthropicUsageIteration } from "@ai-sdk/anthropic";
import { z } from "zod";
import { quotedText, scrubbedText } from "#backends/http";
import type { StreamDrain } from "#backends/wire";
import type { ProviderScrubSet, RefusalEvent } from "#contract";
import { CONTENT_FILTER_FINISH, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";

const FALLBACK_ITERATION = "fallback_message" satisfies AnthropicUsageIteration["type"];

type StopDetails = NonNullable<AnthropicMessageMetadata["stopDetails"]>;

// Each read field's schema bound to the SDK's own value type for that key, so a renamed or retyped field fails `tsc`.
type BoundFields<T, K extends keyof T> = { readonly [P in K]: z.ZodType<T[P]> };

// Only the read fields are parsed, so a bag missing an unread field still yields the refusal's words. An iteration's
// `type` stays a plain string so an iteration kind the API adds never fails the parse; `FALLBACK_ITERATION` binds the
// one member read.
const refusalMetadataSchema = z
  .object({
    stopDetails: z
      .object({ category: z.string().optional(), explanation: z.string().optional() } satisfies BoundFields<StopDetails, "category" | "explanation">)
      .strip()
      .optional(),
    iterations: z
      .array(
        z
          .object({ type: z.string(), model: z.string().optional() } satisfies Partial<Record<keyof AnthropicUsageIteration, z.ZodType>> &
            BoundFields<AnthropicUsageIteration, "model">)
          .strip(),
      )
      .nullish(),
  } satisfies Partial<Record<keyof AnthropicMessageMetadata, z.ZodType>>)
  .strip();

/** The refusal event for a drained turn, or `null` when the turn was not classifier-blocked. */
export function refusalEventOf(drain: StreamDrain, model: string, at: number, secrets: ProviderScrubSet): RefusalEvent | null {
  if (drain.finish.unified !== CONTENT_FILTER_FINISH) {
    return null;
  }
  const parsed = refusalMetadataSchema.safeParse(drain.providerMetadata?.[PROVIDER_OPTIONS_KEY.anthropic]);
  const stopDetails = parsed.success ? parsed.data.stopDetails : undefined;
  const fallback = parsed.success ? parsed.data.iterations?.find((iteration) => iteration.type === FALLBACK_ITERATION) : undefined;
  return {
    kind: "refusal",
    at,
    model: scrubbedText(model, secrets),
    category: stopDetails?.category === undefined ? null : scrubbedText(stopDetails.category, secrets),
    explanation: stopDetails?.explanation === undefined ? null : quotedText(stopDetails.explanation, secrets),
    retried: fallback !== undefined,
    fallbackModel: fallback?.model === undefined ? null : scrubbedText(fallback.model, secrets),
  };
}
