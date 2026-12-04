// backends/wire/image-witness — what each image wire does with each thing an image request states.
// Every feature the request can state has a verdict per wire: carried on the wire's own channel, or dropped with the
// reason. The table is total over the request's fields, so a new field fails `tsc` until every wire names it, and a new
// wire fails the `Record`. A dropped ratio or seed is not sent and is reported by name through
// `imageFeatureWarnings`; the pixel size, the count and the edit input have codes of their own.

import type { ImageDropField, ResolvedWarning } from "@orb/contracts/inference";
import { IMAGE_DROP_FIELDS, WARNING_CODE } from "@orb/contracts/inference";
import type { ImageGenerateRequest } from "#contract";

/** Every field of the request beyond the connection and the signal each task carries. */
type ImageFeature = Exclude<keyof ImageGenerateRequest, "connection" | "signal">;

const DROPPED_PREFIX = "dropped: ";
type Witness = "carried" | `${typeof DROPPED_PREFIX}${string}`;
type ImageWitness = Readonly<Record<ImageFeature, Witness>>;

const IMAGE_WIRES = ["openai-images", "openrouter-images", "chat-modalities", "google"] as const;
type ImageWire = (typeof IMAGE_WIRES)[number];

export const IMAGE_WITNESS = {
  // OpenAI's `/images` routes and their compatible servers: the SDK model names the ratio and the seed unsupported.
  "openai-images": {
    prompt: "carried",
    systemPrompt: "dropped: the images API has no system-prompt channel",
    n: "carried",
    negativePrompt: "carried",
    size: "carried",
    aspectRatio: "dropped: the images API has no aspect-ratio channel",
    seed: "dropped: the images API has no seed channel",
    edit: "carried",
  },
  // OpenRouter's `/images`: `aspect_ratio` and `seed` are body fields of its own.
  "openrouter-images": {
    prompt: "carried",
    systemPrompt: "dropped: the images API has no system-prompt channel",
    n: "carried",
    negativePrompt: "carried",
    size: "carried",
    aspectRatio: "carried",
    seed: "carried",
    edit: "carried",
  },
  // An image-output chat model: the picture rides a chat completion, which has no field for any of these.
  "chat-modalities": {
    prompt: "carried",
    systemPrompt: "carried",
    n: "dropped: the chat-completions image wire has no count channel",
    negativePrompt: "carried",
    size: "dropped: the chat-completions image wire has no size channel",
    aspectRatio: "dropped: the chat-completions image wire has no aspect-ratio channel",
    seed: "dropped: the chat-completions image wire has no seed channel",
    edit: "carried",
  },
  // `imageConfig.aspectRatio` and `generationConfig.seed`.
  google: {
    prompt: "carried",
    systemPrompt: "carried",
    n: "dropped: the model generates one image response per request",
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
  return IMAGE_DROP_FIELDS.flatMap((field: ImageDropField) => {
    const asked = req[field];
    const reason = droppedReason(witness, field);
    return asked === undefined || reason === undefined
      ? []
      : [{ code: WARNING_CODE.imageFeatureDropped, message: `${model}: ${reason}; ${field} was ignored`, field, value: String(asked) }];
  });
}
