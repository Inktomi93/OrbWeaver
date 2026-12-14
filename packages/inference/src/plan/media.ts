// `planImageRequest` — the image-generation planner, with the two image seams beside it: the outbound image-byte
// normalizer and the reply's accounting read. A route's image request is the one plan its wire can carry, or every named
// reason it cannot; a backend sends the plan and spells nothing of its own.
//
// `IMAGE_WITNESS` is the one statement of what each image wire does with each thing a request states: carried on the
// wire's own channel, dropped with the primary source that shows the wire has no channel for it, or refused. It is total
// over the request's fields, so a new field fails `tsc` until every wire names it, and a new wire fails the `Record`.

import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
import { IMAGE_EDIT_REFERENCES_MAX } from "@orb/contracts/imagery";
import type { IMAGE_ARMS, ImageSizeTier, ImageSpelling, TokenDetails, TokenUsage } from "@orb/contracts/inference";
import { acceptsImageEdit, reasoningUsageOf, WARNING_CODE } from "@orb/contracts/inference";
import type { ImageInput } from "@orb/contracts/role-clients";
import { sniffMime } from "@orb/kit/image-sniff";
import { z } from "zod";
import type { GeneratedImage, ImageGenerateRequest, Resolved, ScrubbedText, ScrubbedWarning } from "#contract";
import { joinedText, ownText } from "#contract";
import type { ImageRefusalReason } from "#src/contract/errors.ts";
import { assertNever, ProviderError } from "#src/contract/errors.ts";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import { cacheAxesOf } from "#src/contract/usage-frame.ts";
import type { ImageToPng, NormalizeImageBytes } from "#src/contract/wire.ts";
import type { DroppedVerdict, Witness } from "#src/contract/wire-vocabulary.ts";
import { BASE64, DROPPED_PREFIX, dataUrlOf, PNG_MEDIA_TYPE, REFUSED_PREFIX, reportedCountSchema } from "#src/contract/wire-vocabulary.ts";
import { IMAGE_SIZE_TIER_EDGE } from "./generation.ts";

// ---------------------------------------------------------------------------------------------------------------------
// The witness table

// The request fields every image wire carries: the prompt and the negative prompt ride the text, and an edit's image
// and references ride the wire's file channel. Only the capability can strip an edit.
const CARRIED_FEATURES = ["prompt", "negativePrompt", "edit"] as const;
type CarriedFeature = (typeof CARRIED_FEATURES)[number];
// The request fields a wire may lack a channel for, plus the edit's inpaint mask, the one edit part a wire may lack.
type WireFeature = Exclude<keyof ImageGenerateRequest, "connection" | "signal" | CarriedFeature> | "mask";

// Only the mask may be refused: an edit that names a mask means the picture depends on it, while a dropped count, size,
// ratio or seed still gives the picture asked for, with a warning.
type ImageWitness = Readonly<Record<CarriedFeature, "carried"> & Record<Exclude<WireFeature, "mask">, "carried" | DroppedVerdict> & { readonly mask: Witness }>;

const IMAGE_WIRES = ["openai-images", "openrouter-images", "chat-modalities", "openrouter-chat-modalities", "google"] as const;
type ImageWire = (typeof IMAGE_WIRES)[number];

const IMAGE_WITNESS = {
  // OpenAI's `/images` routes and their compatible servers: the SDK model names the ratio and the seed unsupported.
  "openai-images": {
    prompt: "carried",
    n: "carried",
    negativePrompt: "carried",
    size: "carried",
    aspectRatio:
      "dropped: the images API takes a pixel `size` and no ratio (https://platform.openai.com/docs/api-reference/images/create), and `@ai-sdk/openai-compatible@3.0.104`'s image model refuses `aspectRatio` as unsupported (dist `doGenerate`)",
    seed: "dropped: the images API has no seed (https://platform.openai.com/docs/api-reference/images/create), and `@ai-sdk/openai-compatible@3.0.104`'s image model refuses `seed` as unsupported (dist `doGenerate`)",
    edit: "carried",
    mask: "carried",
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
    mask: "carried",
  },
  // An image-output chat model on a compatible server: the picture rides a chat completion, whose `seed` is the one
  // image field the request takes.
  "chat-modalities": {
    prompt: "carried",
    n: "dropped: a chat completion's `n` asks for alternative choices, and `@ai-sdk/openai-compatible@3.0.104`'s chat model takes no `n` (dist `getArgs`)",
    negativePrompt: "carried",
    size: "dropped: a chat completion has no image size field (https://platform.openai.com/docs/api-reference/chat/create)",
    aspectRatio: "dropped: a chat completion has no aspect-ratio field (https://platform.openai.com/docs/api-reference/chat/create)",
    seed: "carried",
    edit: "carried",
    mask: "dropped: a chat completion has no inpaint-mask field (https://platform.openai.com/docs/api-reference/chat/create)",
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
    mask: "dropped: OpenRouter's chat-completion request has no inpaint-mask field (https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion)",
  },
  // `imageConfig.aspectRatio` and `generationConfig.seed`; a pixel size becomes the ratio it has and the nearest tier.
  google: {
    prompt: "carried",
    n: "dropped: a Gemini image model fixes `candidateCount` at 1 (https://discuss.ai.google.dev/t/gemini-3-1-flash-image-generatecontent-enforceable-billing-bounds-for-six-inline-images/187561)",
    negativePrompt: "carried",
    size: "carried",
    aspectRatio: "carried",
    seed: "carried",
    edit: "carried",
    mask: "refused: Gemini image editing takes no inpaint mask; a generate-content request has no mask field (https://ai.google.dev/api/generate-content)",
  },
} as const satisfies Record<ImageWire, ImageWitness>;

function verdictReason(verdict: Witness, prefix: typeof DROPPED_PREFIX | typeof REFUSED_PREFIX): string | undefined {
  return verdict.startsWith(prefix) ? verdict.slice(prefix.length) : undefined;
}

function carries(wire: ImageWire, feature: WireFeature): boolean {
  return IMAGE_WITNESS[wire][feature] === "carried";
}

// ---------------------------------------------------------------------------------------------------------------------
// The planner

const NEGATIVE_LINE_PREFIX = "\nDo not include: ";
const DEFAULT_N = 1;

type AspectRatio = NonNullable<ImageGenerateRequest["aspectRatio"]>;
type PixelSize = `${number}x${number}`;

// The aspect ratios `@ai-sdk/google` takes.
type GoogleAspectRatio = NonNullable<NonNullable<GoogleLanguageModelOptions["imageConfig"]>["aspectRatio"]>;

// A total record over the SDK's ratios, so a ratio it adds or drops fails `tsc` here.
const GOOGLE_ASPECT_RATIOS: Readonly<Record<GoogleAspectRatio, true>> = {
  "1:1": true,
  "2:3": true,
  "3:2": true,
  "3:4": true,
  "4:3": true,
  "4:5": true,
  "5:4": true,
  "9:16": true,
  "16:9": true,
  "21:9": true,
  "1:8": true,
  "8:1": true,
  "1:4": true,
  "4:1": true,
};

function isGoogleAspectRatio(ratio: string): ratio is GoogleAspectRatio {
  return Object.hasOwn(GOOGLE_ASPECT_RATIOS, ratio);
}

// Google's `imageConfig`: the ratio asked or the one a pixel size has, and the size tier nearest that size.
interface GoogleImageConfig {
  readonly aspectRatio: GoogleAspectRatio;
  readonly imageSize?: ImageSizeTier;
}

interface PlanCommon {
  /** The prompt with the negative prompt folded in: no hosted image wire has a native negative field. */
  readonly prompt: string;
  /** The edit's image and references, in that order; empty when the request edits nothing or the model cannot edit. */
  readonly sources: readonly ImageInput[];
  readonly seed?: number | undefined;
  /** How many pictures the reply should hold. */
  readonly asked: number;
  readonly warnings: readonly ScrubbedWarning[];
}

const IMAGE_CONFIG_KEY = "image_config";
const ASPECT_RATIO_KEY = "aspect_ratio";

// OpenRouter's chat-completion image options, which no SDK option models, so they ride the body.
interface ChatImageBody {
  readonly [IMAGE_CONFIG_KEY]: { readonly [ASPECT_RATIO_KEY]: AspectRatio };
}

interface WireSpellings {
  readonly images: {
    readonly n: number;
    readonly size?: PixelSize | undefined;
    readonly aspectRatio?: AspectRatio | undefined;
    readonly mask?: ImageInput | undefined;
  };
  readonly chat: { readonly extraBody?: ChatImageBody | undefined };
  readonly google: { readonly imageConfig?: GoogleImageConfig | undefined };
}

const SPELLING_OF = {
  "openai-images": "images",
  "openrouter-images": "images",
  "chat-modalities": "chat",
  "openrouter-chat-modalities": "chat",
  google: "google",
} as const satisfies Record<ImageWire, keyof WireSpellings>;

// Whether a wire sends the ratio a stated pixel size has when the request states no ratio of its own.
const RATIO_FROM_SIZE = {
  "openai-images": false,
  "openrouter-images": false,
  "chat-modalities": false,
  "openrouter-chat-modalities": false,
  google: true,
} as const satisfies Record<ImageWire, boolean>;

/** The one image request a route carries, spelled for its wire. */
export type ImagePlan = {
  readonly [W in ImageWire]: { readonly ok: true; readonly wire: W } & PlanCommon & WireSpellings[(typeof SPELLING_OF)[W]];
}[ImageWire];

interface ImageRefusal {
  readonly ok: false;
  readonly refusals: readonly ImageRefusalReason[];
}

// The image wire each openai-compat arm speaks, by the vocabulary the route spells image requests in.
const ARM_WIRE = {
  "images-api": { openrouter: "openrouter-images", openai: "openai-images" },
  "chat-modalities": { openrouter: "openrouter-chat-modalities", openai: "chat-modalities" },
} as const satisfies Record<(typeof IMAGE_ARMS)[number], Record<ImageSpelling, ImageWire>>;

// The image wires one backend serves, as the plan it sends. A backend names its descriptor and gets back a plan of its
// own wires, so a plan for a wire it does not serve is a type error rather than a runtime check.
interface ImageBackend<P extends ImagePlan> {
  /** The wire a resolved route speaks; `null` when the route has none. */
  readonly wireOf: (connection: Resolved) => P["wire"] | null;
  readonly spell: (wire: P["wire"], common: PlanCommon, input: SpellingInput) => P;
}

const OPENAI_COMPAT_IMAGE_WIRES = [
  "openai-images",
  "openrouter-images",
  "chat-modalities",
  "openrouter-chat-modalities",
] as const satisfies readonly ImageWire[];
export type OpenAiCompatImagePlan = Extract<ImagePlan, { readonly wire: (typeof OPENAI_COMPAT_IMAGE_WIRES)[number] }>;
export type GoogleImagePlan = Extract<ImagePlan, { readonly wire: "google" }>;

/** The openai-compat backend's wires: the images API or a chat completion, by the route's arm and spelling. A route
 *  that names no arm has none. */
export const OPENAI_COMPAT_IMAGES: ImageBackend<OpenAiCompatImagePlan> = {
  wireOf: (connection) => {
    const arm = connection.features.images;
    return arm === undefined ? null : ARM_WIRE[arm][connection.features.imageSpelling];
  },
  spell: (wire, common, input) => {
    switch (wire) {
      case "openai-images":
      case "openrouter-images":
        return { ok: true, wire, ...common, ...imagesSpelling(input, common.sources.length > 0) };
      case "chat-modalities":
      case "openrouter-chat-modalities":
        return {
          ok: true,
          wire,
          ...common,
          ...(input.ratio === undefined ? {} : { extraBody: { [IMAGE_CONFIG_KEY]: { [ASPECT_RATIO_KEY]: input.ratio } } }),
        };
      default:
        return assertNever(wire, ownText`OPENAI_COMPAT_IMAGES.spell`);
    }
  },
};

/** The Google backend's one wire. */
export const GOOGLE_IMAGES: ImageBackend<GoogleImagePlan> = {
  wireOf: () => "google",
  spell: (wire, common, input) => ({ ok: true, wire, ...common, ...googleSpelling(input, common.warnings) }),
};

type Refusals = ImageRefusalReason[];

function foldNegative(prompt: string, negativePrompt: string | undefined): string {
  return negativePrompt !== undefined && negativePrompt.length > 0 ? `${prompt}${NEGATIVE_LINE_PREFIX}${negativePrompt}` : prompt;
}

// One warning per feature the request states on a wire that drops it. The pixel size, the count and the edit mask
// have codes of their own; a ratio or seed names the field and what was asked.
const DROP_WARNING: Readonly<Record<WireFeature, (req: ImageGenerateRequest, note: string, editing: boolean) => ScrubbedWarning | undefined>> = {
  n: (req, note) =>
    req.n !== undefined && req.n !== DEFAULT_N
      ? { code: WARNING_CODE.imageCountDropped, message: quotedText(`${note}; n was ignored`, NO_PROVIDER_SECRETS) }
      : undefined,
  size: (req, note) =>
    req.size === undefined ? undefined : { code: WARNING_CODE.imageSizeDropped, message: quotedText(`${note}; size was ignored`, NO_PROVIDER_SECRETS) },
  aspectRatio: (req, note) =>
    req.aspectRatio === undefined
      ? undefined
      : {
          code: WARNING_CODE.imageFeatureDropped,
          message: quotedText(`${note}; aspectRatio was ignored`, NO_PROVIDER_SECRETS),
          field: "aspectRatio",
          value: req.aspectRatio,
        },
  seed: (req, note) =>
    req.seed === undefined
      ? undefined
      : { code: WARNING_CODE.imageFeatureDropped, message: quotedText(`${note}; seed was ignored`, NO_PROVIDER_SECRETS), field: "seed", value: req.seed },
  mask: (req, note, editing) =>
    req.edit?.mask !== undefined && editing
      ? { code: WARNING_CODE.imageEditDropped, message: quotedText(`${note}; the mask was dropped`, NO_PROVIDER_SECRETS) }
      : undefined,
};

function isWireFeature(key: string): key is WireFeature {
  return Object.hasOwn(DROP_WARNING, key);
}

// Read off the total `Record`, so a feature the witness gains is walked without a second list to keep.
const WIRE_FEATURES: readonly WireFeature[] = Object.keys(DROP_WARNING).filter(isWireFeature);

// The init image and its references, clamped, when the capability admits an edit; else nothing, with a warning.
function editSources(req: ImageGenerateRequest, canEdit: boolean, warnings: ScrubbedWarning[]): readonly ImageInput[] {
  const { edit } = req;
  if (edit === undefined) {
    return [];
  }
  const model = req.connection.model;
  if (!canEdit) {
    warnings.push({
      code: WARNING_CODE.imageEditDropped,
      message: ownText`${model} lacks image-edit capability; generated text→image without the edit/reference input`,
    });
    return [];
  }
  const sources = [...(edit.image === undefined ? [] : [edit.image]), ...(edit.references ?? []).slice(0, IMAGE_EDIT_REFERENCES_MAX)];
  if (sources.length === 0) {
    warnings.push({ code: WARNING_CODE.imageEditDropped, message: ownText`${model}: the edit carried no image this wire can use; generated text→image` });
  }
  return sources;
}

function aspectRatioOf(width: number, height: number): AspectRatio {
  let a = width;
  let b = height;
  while (b !== 0) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return `${width / a}:${height / a}`;
}

// The ratio the wire sends: the one the request states where the wire carries it, else, on a wire that reads a size as
// its ratio (`RATIO_FROM_SIZE`), the one its pixel size has. A ratio the model's row does not list is refused, before any request leaves.
function plannedRatio(req: ImageGenerateRequest, wire: ImageWire, listed: readonly string[] | undefined, refusals: Refusals): AspectRatio | undefined {
  const stated = carries(wire, "aspectRatio") ? req.aspectRatio : undefined;
  const { size } = req;
  const ratio = stated ?? (RATIO_FROM_SIZE[wire] && size !== undefined ? aspectRatioOf(size.width, size.height) : undefined);
  if (ratio !== undefined && listed !== undefined && !listed.includes(ratio)) {
    const asked = stated !== undefined || size === undefined ? "" : ` (asked ${String(size.width)}x${String(size.height)})`;
    // The ratio is the caller's, so the sentence is scrubbed rather than proven own words.
    refusals.push({
      cause: "ratio-unlisted",
      message: quotedText(`${req.connection.model} takes no ${ratio} aspect ratio${asked}; it takes ${listed.join(", ")}`, NO_PROVIDER_SECRETS),
    });
  }
  return ratio;
}

// The size tier nearest the asked size by its geometric-mean side, so a 2:3 preset at 1024 by 1536 stays on 1K instead
// of rounding up to 2K. Only a model whose row lists tiers takes one.
function nearestTier(size: ImageGenerateRequest["size"], tiers: readonly ImageSizeTier[] | undefined): ImageSizeTier | undefined {
  if (size === undefined) {
    return undefined;
  }
  const side = Math.sqrt(size.width * size.height);
  const distance = (tier: ImageSizeTier): number => Math.abs(Math.log(side / IMAGE_SIZE_TIER_EDGE[tier]));
  return tiers?.toSorted((a, b) => distance(a) - distance(b))[0];
}

// What a route refuses before its wire is read: a model that makes no pictures. The resolver already refuses a row
// whose kind cannot serve `generateImage`, so only a generation model reaches here.
function modelRefusals(connection: Resolved, label: ScrubbedText): Refusals {
  const { capability } = connection;
  return capability.kind === "generation" && capability.generation.output.modalities.includes("image")
    ? []
    : [{ cause: "no-image-output", message: ownText`${label}: the model does not produce images` }];
}

// The mask, when the request names one and the wire refuses it; the witness type lets only the mask be refused.
function maskRefusals(wire: ImageWire, req: ImageGenerateRequest): Refusals {
  const refused = verdictReason(IMAGE_WITNESS[wire].mask, REFUSED_PREFIX);
  return refused !== undefined && req.edit?.mask !== undefined
    ? [{ cause: "feature-refused", message: ownText`${req.connection.model}: ${quotedText(refused, NO_PROVIDER_SECRETS)}` }]
    : [];
}

// One warning per stated feature the wire drops.
function dropWarnings(wire: ImageWire, req: ImageGenerateRequest, editing: boolean): ScrubbedWarning[] {
  return WIRE_FEATURES.flatMap((feature) => {
    const dropped = verdictReason(IMAGE_WITNESS[wire][feature], DROPPED_PREFIX);
    return (dropped === undefined ? undefined : DROP_WARNING[feature](req, `${req.connection.model}: ${dropped}`, editing)) ?? [];
  });
}

function pixelSize(size: NonNullable<ImageGenerateRequest["size"]>): PixelSize {
  return `${size.width}x${size.height}`;
}

/** Plan one image request on `backend`'s wires: the one request the route's wire carries, or every reason it cannot. */
export function planImageRequest<P extends ImagePlan>(req: ImageGenerateRequest, backend: ImageBackend<P>): P | ImageRefusal {
  const { connection } = req;
  const label = ownText`${connection.providerId} generateImage (${connection.model})`;
  const refusals = modelRefusals(connection, label);
  const wire = backend.wireOf(connection);
  if (wire === null) {
    return {
      ok: false,
      refusals: [...refusals, { cause: "no-image-wire", message: ownText`${label}: the connection's route declares no image-generation arm` }],
    };
  }
  const generation = connection.capability.kind === "generation" ? connection.capability.generation : undefined;
  const warnings: ScrubbedWarning[] = [];
  const sources = editSources(req, generation !== undefined && acceptsImageEdit(generation), warnings);
  warnings.push(...dropWarnings(wire, req, sources.length > 0));
  refusals.push(...maskRefusals(wire, req));
  const ratio = plannedRatio(req, wire, generation?.image?.aspectRatios, refusals);
  if (refusals.length > 0) {
    return { ok: false, refusals };
  }
  const common: PlanCommon = {
    prompt: foldNegative(req.prompt, req.negativePrompt),
    sources,
    ...(carries(wire, "seed") && req.seed !== undefined ? { seed: req.seed } : {}),
    asked: carries(wire, "n") ? (req.n ?? DEFAULT_N) : DEFAULT_N,
    warnings,
  };
  return backend.spell(wire, common, { req, ratio, tiers: generation?.image?.sizes });
}

interface SpellingInput {
  readonly req: ImageGenerateRequest;
  readonly ratio: AspectRatio | undefined;
  readonly tiers: readonly ImageSizeTier[] | undefined;
}

function imagesSpelling({ req, ratio }: SpellingInput, editing: boolean): WireSpellings["images"] {
  return {
    n: req.n ?? DEFAULT_N,
    ...(ratio === undefined ? {} : { aspectRatio: ratio }),
    ...(req.size === undefined ? {} : { size: pixelSize(req.size) }),
    ...(req.edit?.mask !== undefined && editing ? { mask: req.edit.mask } : {}),
  };
}

// A ratio the SDK does not take is dropped with a warning: the SDK would refuse the whole request before it left.
function googleSpelling({ req, ratio, tiers }: SpellingInput, warnings: readonly ScrubbedWarning[]): WireSpellings["google"] & Pick<PlanCommon, "warnings"> {
  if (ratio === undefined) {
    return { warnings };
  }
  if (!isGoogleAspectRatio(ratio)) {
    const dropped: ScrubbedWarning = {
      code: WARNING_CODE.imageFeatureDropped,
      message: quotedText(`${req.connection.model}: Gemini takes no ${ratio} aspect ratio; aspectRatio was ignored`, NO_PROVIDER_SECRETS),
      field: "aspectRatio",
      value: ratio,
    };
    return { warnings: [...warnings, dropped] };
  }
  const imageSize = nearestTier(req.size, tiers);
  return { imageConfig: imageSize === undefined ? { aspectRatio: ratio } : { aspectRatio: ratio, imageSize }, warnings };
}

/** The plan a backend sends, or a typed refusal naming every reason before any byte goes out. The refusal carries each
 *  reason as data (`imageRefusals`); its message is those reasons' sentences joined, for the reader of a log line. */
export function requireImagePlan<P extends ImagePlan>(req: ImageGenerateRequest, backend: ImageBackend<P>): P {
  const plan = planImageRequest(req, backend);
  if (!plan.ok) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: joinedText(
        plan.refusals.map((refusal) => refusal.message),
        "; ",
      ),
      imageRefusals: plan.refusals,
    });
  }
  return plan;
}

// ---------------------------------------------------------------------------------------------------------------------
// The reply

const imageTokenDetailFieldsSchema = z
  .object({
    ["text_tokens"]: reportedCountSchema,
    ["image_tokens"]: reportedCountSchema,
    ["audio_tokens"]: reportedCountSchema,
    ["video_tokens"]: reportedCountSchema,
    ["file_tokens"]: reportedCountSchema,
    ["cached_tokens"]: reportedCountSchema,
    ["cache_write_tokens"]: reportedCountSchema,
    ["reasoning_tokens"]: reportedCountSchema,
  })
  .strip();
const imageTokenDetailSchema = imageTokenDetailFieldsSchema.nullish().catch(null);
const imageReplyUsageSchema = z
  .looseObject({
    ["input_tokens"]: reportedCountSchema,
    ["output_tokens"]: reportedCountSchema,
    ["prompt_tokens"]: reportedCountSchema,
    ["completion_tokens"]: reportedCountSchema,
    ["input_tokens_details"]: imageTokenDetailSchema,
    ["output_tokens_details"]: imageTokenDetailSchema,
    ["prompt_tokens_details"]: imageTokenDetailSchema,
    ["completion_tokens_details"]: imageTokenDetailSchema,
    ["cache_read_input_tokens"]: reportedCountSchema,
    ["cache_creation_input_tokens"]: reportedCountSchema,
  })
  .nullish()
  .catch(null);
const IMAGE_USAGE_MODALITIES = [
  ["text_tokens", "text"],
  ["image_tokens", "image"],
  ["audio_tokens", "audio"],
  ["video_tokens", "video"],
  ["file_tokens", "file"],
] as const;

type ImageReplyUsage = z.infer<typeof imageReplyUsageSchema>;

function imageTokenDetails(details: z.infer<typeof imageTokenDetailFieldsSchema> | null | undefined): TokenDetails["input"] {
  if (details === null || details === undefined) {
    return;
  }
  const known = IMAGE_USAGE_MODALITIES.flatMap(([key, modality]) => {
    const tokens = details[key];
    return typeof tokens === "number" ? [{ modality, tokens }] : [];
  });
  return known.length === 0 ? undefined : known;
}

// Which spelling a reply's usage uses: the images API's `input_tokens`, or a chat completion's `prompt_tokens`, which
// OpenRouter's `/images` reply also uses.
type ImageUsageSpelling = "input-output" | "prompt-completion";

const USAGE_KEYS = {
  "input-output": { input: "input_tokens", output: "output_tokens", inputDetails: "input_tokens_details", outputDetails: "output_tokens_details" },
  "prompt-completion": {
    input: "prompt_tokens",
    output: "completion_tokens",
    inputDetails: "prompt_tokens_details",
    outputDetails: "completion_tokens_details",
  },
} as const satisfies Record<ImageUsageSpelling, Record<"input" | "output" | "inputDetails" | "outputDetails", keyof NonNullable<ImageReplyUsage>>>;

export interface ImageReplyAccounting {
  /** The reply's `usage` object as it arrived, unknown keys kept, for a cost reader; `null` when it had none. */
  readonly usage: ImageReplyUsage;
  readonly tokens: TokenUsage & { readonly tokenDetails: TokenDetails | null };
}

const imageReplySchema = z.object({ usage: imageReplyUsageSchema }).strip();

/** The token accounting an image reply reports, from a reply that carries a raw `usage`: the images API's body, or a
 *  chat completion's raw usage under `usage`. Shared by every image wire that reports OpenAI-shaped usage; a malformed
 *  count reads as unreported, never as a failed turn. */
export function imageReplyAccounting(reply: unknown, spelling: ImageUsageSpelling): ImageReplyAccounting {
  const parsed = imageReplySchema.safeParse(reply);
  const usage = parsed.success ? parsed.data.usage : null;
  const keys = USAGE_KEYS[spelling];
  const input = usage?.[keys.inputDetails];
  const output = usage?.[keys.outputDetails];
  const inputDetails = imageTokenDetails(input);
  const outputDetails = imageTokenDetails(output);
  const cache = cacheAxesOf({
    detailRead: input?.cached_tokens,
    detailWrite: input?.cache_write_tokens,
    topRead: usage?.cache_read_input_tokens,
    topWrite: usage?.cache_creation_input_tokens,
  });
  return {
    usage,
    tokens: {
      tokensIn: usage?.[keys.input] ?? null,
      tokensOut: usage?.[keys.output] ?? null,
      cacheReadTokens: cache.read,
      cacheWriteTokens: cache.write,
      ...reasoningUsageOf(output?.reasoning_tokens, "measured"),
      tokenDetails:
        inputDetails === undefined && outputDetails === undefined
          ? null
          : { ...(inputDetails === undefined ? {} : { input: inputDetails }), ...(outputDetails === undefined ? {} : { output: outputDetails }) },
    },
  };
}

/** The pictures a reply returned, checked against the plan: none is a failed call, and fewer than asked is said. */
export function imageReplyOf(
  plan: ImagePlan,
  reply: { readonly images: readonly GeneratedImage[]; readonly label: ScrubbedText; readonly model: string },
): { readonly images: readonly GeneratedImage[]; readonly warnings: readonly ScrubbedWarning[] } {
  if (reply.images.length === 0) {
    // A reply that ran and made no image is not retried on any wire: a retry spends again for the same answer.
    throw new ProviderError({ kind: "server", retryable: false, message: ownText`${reply.label}: image generation returned no images` });
  }
  // An endpoint may take `n` and still answer with fewer pictures; the room is told, same as a wire with no count channel.
  const short =
    reply.images.length < plan.asked
      ? [
          {
            code: WARNING_CODE.imageCountDropped,
            message: quotedText(`${reply.model}: asked for ${plan.asked} images and the endpoint returned ${reply.images.length}`, NO_PROVIDER_SECRETS),
          },
        ]
      : [];
  return { images: reply.images, warnings: short };
}

// ---------------------------------------------------------------------------------------------------------------------
// Outbound image bytes
//
// A hosted vision, embed or edit turn base64-labels raw bytes into a `data:` URL. A GIF sent as-is is mislabeled and is an
// animated multi-frame blob most hosted decoders reject, so GIF and unknown bytes are decoded to a single first-frame PNG
// through an injected transform (`ImageToPng`, so this package imports no image library); the decode also strips all
// metadata before the bytes leave the box. `@orb/kit/image-sniff` decides synchronously, so the common static-format path
// never allocates a second buffer.

const JPEG_MIME = "image/jpeg";
const WEBP_MIME = "image/webp";

// Build the image-normalizing wire op. Recognized static formats keep their bytes and exact MIME; GIF and unknown
// bytes are decoded to PNG (metadata stripped) via the injected `toPng`.
function createImageNormalizer(toPng: ImageToPng): NormalizeImageBytes {
  return async (bytes) => {
    const mime = sniffMime(bytes);
    if (mime === PNG_MEDIA_TYPE || mime === JPEG_MIME || mime === WEBP_MIME) {
      return { bytes, mediaType: mime };
    }
    return { bytes: await toPng(bytes), mediaType: PNG_MEDIA_TYPE };
  };
}

// The normalizer when no transform is wired: byte-identical passthrough labelled `image/png`, with no GIF decode.
const passthroughImageNormalizer: NormalizeImageBytes = (bytes) => Promise.resolve({ bytes, mediaType: PNG_MEDIA_TYPE });

/** The normalizer a backend uses: the decoding one when a transform is wired, else the passthrough. */
export function imageNormalizerFor(toPng: ImageToPng | undefined): NormalizeImageBytes {
  return toPng === undefined ? passthroughImageNormalizer : createImageNormalizer(toPng);
}

/** One image input as a URL a hosted wire accepts: a string passes through; raw bytes are normalized, then
 *  base64-encoded into a data URL with the normalized MIME. */
export async function toImageUrl(image: ImageInput, normalize: NormalizeImageBytes): Promise<string> {
  if (typeof image === "string") {
    return image;
  }
  const { bytes, mediaType } = await normalize(image);
  return dataUrlOf(mediaType, Buffer.from(bytes).toString(BASE64));
}
