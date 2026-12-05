// The direct wire's CLASSIFIER-BLOCK fold. A Fable safety block is a 200 with the V4 finish
// `content-filter` and, when the API attaches one, `providerMetadata.anthropic.stopDetails` (the category + a
// human explanation; the SDK's `mapAnthropicStopDetails`, `@ai-sdk/anthropic@4.0.85`); when
// the caller asked for `fallbacks` the API may have retried server-side, which `usage.iterations` records as a
// `fallback_message` entry with the model that answered. All of it lands on the EXISTING `refusal` ChatEvent —
// the same member the agent-sdk wire emits from its `model_refusal_*` frames — so a consumer reads one shape.
// Branch on the FINISH REASON, never on `stop_details` presence: the API may refuse with no details at all.

import type { AnthropicMessageMetadata, AnthropicUsageIteration } from "@ai-sdk/anthropic";
import { z } from "zod";
import type { ChatEvent } from "#contract";
import type { StreamDrain } from "#src/contract/v4.ts";
import { CONTENT_FILTER_FINISH, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";

const FALLBACK_ITERATION = "fallback_message" satisfies AnthropicUsageIteration["type"];

// Each shape's keys are bound to the SDK type, so a field the SDK renames fails `tsc`. Only the read fields are parsed,
// so a bag missing an unread field still yields the refusal's words.
const refusalMetadataSchema = z
  .object({
    stopDetails: z
      .object({ category: z.string().optional(), explanation: z.string().optional() } satisfies Partial<
        Record<keyof NonNullable<AnthropicMessageMetadata["stopDetails"]>, z.ZodType>
      >)
      .strip()
      .optional(),
    iterations: z
      .array(z.object({ type: z.string(), model: z.string().optional() } satisfies Partial<Record<keyof AnthropicUsageIteration, z.ZodType>>).strip())
      .nullish(),
  } satisfies Partial<Record<keyof AnthropicMessageMetadata, z.ZodType>>)
  .strip();

type RefusalEvent = Extract<ChatEvent, { readonly kind: "refusal" }>;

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
