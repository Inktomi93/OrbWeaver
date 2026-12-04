// backends/wire/image-witness — what each image wire does with each thing an image request states.
// Every feature the request can state has a verdict per wire: carried on the wire's own channel, or dropped with the
// primary source that shows the wire has no channel for it. The table is total over the request's fields, so a new field
// fails `tsc` until every wire names it, and a new wire fails the `Record`. A dropped ratio or seed is not sent and is
// reported by name through `imageFeatureWarnings`; the pixel size, the count and the edit input have codes of their own.

import type { ImageDropField, ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { ImageGenerateRequest } from "#contract";

/** Every field of the request beyond the connection and the signal each task carries. */
type ImageFeature = Exclude<keyof ImageGenerateRequest, "connection" | "signal">;

const DROPPED_PREFIX = "dropped: ";
type Witness = "carried" | `${typeof DROPPED_PREFIX}${string}`;
type ImageWitness = Readonly<Record<ImageFeature, Witness>>;

const IMAGE_WIRES = ["openai-images", "openrouter-images", "chat-modalities", "openrouter-chat-modalities", "google"] as const;
type ImageWire = (typeof IMAGE_WIRES)[number];

export const IMAGE_WITNESS = {
  // OpenAI's `/images` routes and their compatible servers: the SDK model names the ratio and the seed unsupported.
  "openai-images": {
    prompt: "carried",
    n: "carried",
    negativePrompt: "carried",
    size: "carried",
    aspectRatio:
      "dropped: the images API takes a pixel `size` and no ratio (https://platform.openai.com/docs/api-reference/images/create), and `@ai-sdk/openai-compatible@3.0.75`'s image model refuses `aspectRatio` as unsupported (dist `doGenerate`)",
    seed: "dropped: the images API has no seed (https://platform.openai.com/docs/api-reference/images/create), and `@ai-sdk/openai-compatible@3.0.75`'s image model refuses `seed` as unsupported (dist `doGenerate`)",
    edit: "carried",
  },
  // OpenRouter's `/images`: `aspect_ratio` and `seed` are body fields of its own.
  "openrouter-images": {
    prompt: "carried",
    n: "carried",
    negativePrompt: "carried",
    size: "carried",
    aspectRatio: "carried",
    seed: "carried",
    edit: "carried",
  },
  // An image-output chat model on a compatible server: the picture rides a chat completion, whose `seed` is the one
  // image field the request takes.
  "chat-modalities": {
    prompt: "carried",
    n: "dropped: a chat completion's `n` asks for alternative choices, and `@ai-sdk/openai-compatible@3.0.75`'s chat model takes no `n` (dist `getArgs`)",
    negativePrompt: "carried",
    size: "dropped: a chat completion has no image size field (https://platform.openai.com/docs/api-reference/chat/create)",
    aspectRatio: "dropped: a chat completion has no aspect-ratio field (https://platform.openai.com/docs/api-reference/chat/create)",
    seed: "carried",
    edit: "carried",
  },
  // An image-output chat model on OpenRouter: the ratio rides `image_config.aspect_ratio` and the seed `seed`.
  "openrouter-chat-modalities": {
    prompt: "carried",
    n: "dropped: OpenRouter's chat-completion request has no `n` (https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion)",
    negativePrompt: "carried",
    size: "dropped: OpenRouter's chat completion carries image options only in the per-model `image_config` map, which names no pixel size (https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion, ImageConfig)",
    aspectRatio: "carried",
    seed: "carried",
    edit: "carried",
  },
  // `imageConfig.aspectRatio` and `generationConfig.seed`.
  google: {
    prompt: "carried",
    n: "dropped: a Gemini image model fixes `candidateCount` at 1 (https://discuss.ai.google.dev/t/gemini-3-1-flash-image-generatecontent-enforceable-billing-bounds-for-six-inline-images/187561)",
    negativePrompt: "carried",
    size: "carried",
    aspectRatio: "carried",
    seed: "carried",
    edit: "carried",
  },
} as const satisfies Record<ImageWire, ImageWitness>;

/** The reason a wire drops a feature, or `undefined` when it carries it. */
function droppedReason(witness: ImageWitness, feature: ImageFeature): string | undefined {
  const verdict = witness[feature];
  return verdict === "carried" ? undefined : verdict.slice(DROPPED_PREFIX.length);
}

/** Whether the wire has a channel for the feature, so the call sends it. */
export function carries(witness: ImageWitness, feature: ImageFeature): boolean {
  return droppedReason(witness, feature) === undefined;
}

/** One warning per ratio or seed the request states and the wire has no channel for, naming the field and what was
 *  asked. A wire that carries the field sends it and reports nothing here. */
export function imageFeatureWarnings(model: string, witness: ImageWitness, req: ImageGenerateRequest): ResolvedWarning[] {
  const note = (field: ImageDropField, reason: string): string => `${model}: ${reason}; ${field} was ignored`;
  const ratioReason = droppedReason(witness, "aspectRatio");
  const seedReason = droppedReason(witness, "seed");
  const warnings: ResolvedWarning[] = [];
  if (req.aspectRatio !== undefined && ratioReason !== undefined) {
    warnings.push({ code: WARNING_CODE.imageFeatureDropped, message: note("aspectRatio", ratioReason), field: "aspectRatio", value: req.aspectRatio });
  }
  if (req.seed !== undefined && seedReason !== undefined) {
    warnings.push({ code: WARNING_CODE.imageFeatureDropped, message: note("seed", seedReason), field: "seed", value: req.seed });
  }
  return warnings;
}
