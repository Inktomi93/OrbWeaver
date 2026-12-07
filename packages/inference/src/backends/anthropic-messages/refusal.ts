// The direct wire's CLASSIFIER-BLOCK fold. A Fable safety block is a 200 with the V4 finish
// `content-filter` and, when the API attaches one, `providerMetadata.anthropic.stopDetails` (the category + a
// human explanation; the SDK's `mapAnthropicStopDetails`, `@ai-sdk/anthropic@4.0.115`); when
// the request body names `fallbacks` the API may have retried server-side, which `usage.iterations` records as a
// `fallback_message` entry with the model that answered. No computed field sends `fallbacks`; only the user's own body
// does, as a passed-through extra. All of it lands on the EXISTING `refusal` ChatEvent —
// the same member the agent-sdk wire emits from its `model_refusal_*` frames — so a consumer reads one shape.
// Branch on the FINISH REASON, never on `stop_details` presence: the API may refuse with no details at all.

import type { AnthropicMessageMetadata, AnthropicUsageIteration } from "@ai-sdk/anthropic";
import { z } from "zod";
import type { RefusalEvent } from "#contract";
import type { StreamDrain } from "#src/contract/v4.ts";
import { CONTENT_FILTER_FINISH, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";

const FALLBACK_ITERATION = "fallback_message" satisfies AnthropicUsageIteration["type"];

type StopDetails = NonNullable<AnthropicMessageMetadata["stopDetails"]>;

/** Each read field's schema bound to the SDK's own value type for that key, so a renamed or retyped field fails `tsc`. */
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
export function refusalEventOf(drain: StreamDrain, model: string, at: number): RefusalEvent | null {
  if (drain.finish.unified !== CONTENT_FILTER_FINISH) {
    return null;
  }
  const parsed = refusalMetadataSchema.safeParse(drain.providerMetadata?.[PROVIDER_OPTIONS_KEY.anthropic]);
  const stopDetails = parsed.success ? parsed.data.stopDetails : undefined;
  const fallback = parsed.success ? parsed.data.iterations?.find((iteration) => iteration.type === FALLBACK_ITERATION) : undefined;
  return {
    kind: "refusal",
    at,
    model,
    category: stopDetails?.category ?? null,
    explanation: stopDetails?.explanation ?? null,
    retried: fallback !== undefined,
    fallbackModel: fallback?.model ?? null,
  };
}
