// The `generateImage` task on the openai-compat wire — ONE task, the wire ARM chosen from the row:
//   • `images-api` — the SDK's `ImageModelV4.doGenerate` (OpenAI `/v1/images/generations` + `/edits`,
//     OpenRouter `/images`), base64 bytes back;
//   • `chat-modalities` — a chat `doGenerate` with `modalities: ["text","image"]`, the pictures on the reply's
//     `file` parts (the arm for image-output CHAT models with no images-API listing).
// The edit BELT: an `edit` payload on a model whose capability lacks `image.edit` is
// stripped whole with `image_edit_dropped` and the call falls back to text→image — never a throw. The
// negative prompt folds into the text on the chat arm (no hosted chat wire has a native negative field).

import type { ImageModelV4File } from "@ai-sdk/provider";
import { IMAGE_EDIT_REFERENCES_MAX } from "@orb/contracts/imagery";
import type { GenerationUsage, ResolvedWarning, ResponseCache, TokenDetails, TokenUsage } from "@orb/contracts/inference";
import { acceptsImageEdit, builtinImageBaseUrl } from "@orb/contracts/inference";
import type { ImageInput } from "@orb/contracts/role-clients";
import { z } from "zod";
import type { GeneratedImage, ImageGenerateRequest, ImageGenerateResult, ProviderScrubSet } from "#contract";
import { ProviderError } from "#contract";
import type { ImagesDeps, ModelCall } from "#src/contract/openai-backend.ts";
import type { MeasuredCost } from "#src/contract/v4.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { providerErrorFromHttp } from "../http/error-classify.ts";
import { responseCacheOf } from "../http/response-cache.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { generationUsageOf, measuredCostOf, rawMeasuredOpenRouterCostOf, sdkWarnings } from "../v4/result.ts";
import { generatedImageOf } from "../v4/stream.ts";
import { toImageUrl } from "../wire/image-normalize.ts";
import { carries, IMAGE_WITNESS, imageFeatureWarnings } from "../wire/image-witness.ts";
import { imageModelFor, languageModelFor } from "./model.ts";

const MAX_REFERENCE_IMAGES = IMAGE_EDIT_REFERENCES_MAX;
const IMAGE_CONFIG_KEY = "image_config";
const ASPECT_RATIO_KEY = "aspect_ratio";
const NEGATIVE_LINE_PREFIX = "\nDo not include: ";
const DEFAULT_N = 1;
const PNG_MEDIA = "image/png";
const DATA_URL_RE = /^data:(?<mime>[^;,]+);base64,(?<data>.*)$/su;
const reportedCount = z.number().int().nonnegative().nullish().catch(null);
const imageTokenDetailFieldsSchema = z
  .object({
    text_tokens: reportedCount,
    image_tokens: reportedCount,
    audio_tokens: reportedCount,
    video_tokens: reportedCount,
    file_tokens: reportedCount,
    cached_tokens: reportedCount,
    cache_write_tokens: reportedCount,
    reasoning_tokens: reportedCount,
  })
  .strip();
const imageTokenDetailSchema = imageTokenDetailFieldsSchema.nullish().catch(null);
const imageResponseSchema = z
  .object({
    usage: z
      .looseObject({
        input_tokens: reportedCount,
        output_tokens: reportedCount,
        prompt_tokens: reportedCount,
        completion_tokens: reportedCount,
        input_tokens_details: imageTokenDetailSchema,
        output_tokens_details: imageTokenDetailSchema,
        prompt_tokens_details: imageTokenDetailSchema,
        completion_tokens_details: imageTokenDetailSchema,
      })
      .nullish()
      .catch(null),
  })
  .strip();
const IMAGE_USAGE_MODALITIES = [
  ["text_tokens", "text"],
  ["image_tokens", "image"],
  ["audio_tokens", "audio"],
  ["video_tokens", "video"],
  ["file_tokens", "file"],
] as const;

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

function imageApiTokenUsage(usage: z.infer<typeof imageResponseSchema>["usage"], openrouter: boolean): TokenUsage {
  const input = openrouter ? usage?.prompt_tokens_details : usage?.input_tokens_details;
  const output = openrouter ? usage?.completion_tokens_details : usage?.output_tokens_details;
  return {
    tokensIn: (openrouter ? usage?.prompt_tokens : usage?.input_tokens) ?? null,
    tokensOut: (openrouter ? usage?.completion_tokens : usage?.output_tokens) ?? null,
    cacheReadTokens: input?.cached_tokens ?? null,
    cacheWriteTokens: input?.cache_write_tokens ?? null,
    reasoningTokens: output?.reasoning_tokens ?? null,
  };
}

function normalizedImageUsage(
  usage: z.infer<typeof imageResponseSchema>["usage"],
  promptFields: boolean,
  measured: MeasuredCost | null,
  responseCache: ResponseCache | undefined,
): GenerationUsage {
  const input = promptFields ? usage?.prompt_tokens_details : usage?.input_tokens_details;
  const output = promptFields ? usage?.completion_tokens_details : usage?.output_tokens_details;
  const inputDetails = imageTokenDetails(input);
  const outputDetails = imageTokenDetails(output);
  const cost = measured ?? (responseCache?.status === "hit" ? { costUsd: 0, costDetails: { totalUsd: 0 } } : null);
  return {
    ...generationUsageOf(undefined, undefined, cost),
    ...imageApiTokenUsage(usage, promptFields),
    tokenDetails:
      inputDetails === undefined && outputDetails === undefined
        ? null
        : {
            ...(inputDetails === undefined ? {} : { input: inputDetails }),
            ...(outputDetails === undefined ? {} : { output: outputDetails }),
          },
    ...(responseCache === undefined ? {} : { responseCache }),
  };
}

/** Normalize only the reported accounting fields; the SDK still receives the original image response. */
function imageApiUsage(body: unknown, headers: Headers, openrouter: boolean, secrets: ProviderScrubSet): GenerationUsage {
  const raw = imageResponseSchema.safeParse(body);
  const usage = raw.success ? raw.data.usage : null;
  return normalizedImageUsage(
    usage,
    openrouter,
    openrouter ? rawMeasuredOpenRouterCostOf(usage) : null,
    openrouter ? responseCacheOf(Object.fromEntries(headers.entries()), secrets) : undefined,
  );
}

function foldNegative(prompt: string, negativePrompt: string | undefined): string {
  return negativePrompt !== undefined && negativePrompt.length > 0 ? `${prompt}${NEGATIVE_LINE_PREFIX}${negativePrompt}` : prompt;
}

/** The edit belt: the init image + its references (clamped) when the capability admits an edit; else nothing
 *  and a warning. Returns the images the arm sends and whether a mask was dropped. */
function editSources(req: ImageGenerateRequest, warnings: ResolvedWarning[]): readonly ImageInput[] {
  const edit = req.edit;
  if (edit === undefined) {
    return [];
  }
  const capability = req.connection.capability;
  if (capability.kind !== "generation" || !acceptsImageEdit(capability.generation)) {
    warnings.push({
      code: "image_edit_dropped",
      message: `${req.connection.model} lacks image-edit capability; generated text→image without the edit/reference input`,
    });
    return [];
  }
  const sources = [...(edit.image !== undefined ? [edit.image] : []), ...(edit.references ?? []).slice(0, MAX_REFERENCE_IMAGES)];
  if (sources.length === 0) {
    warnings.push({ code: "image_edit_dropped", message: `${req.connection.model}: the edit carried no image this wire can use; generated text→image` });
  }
  return sources;
}

async function toImageFile(image: ImageInput, normalize: NormalizeImageBytes): Promise<ImageModelV4File> {
  if (typeof image === "string") {
    const match = DATA_URL_RE.exec(image);
    if (match?.groups !== undefined) {
      return { type: "file", mediaType: match.groups["mime"] ?? PNG_MEDIA, data: match.groups["data"] ?? "" };
    }
    throw new ProviderError({ kind: "invalid", retryable: false, message: "the images API takes image BYTES or a data URL, not a remote URL" });
  }
  const { bytes, mediaType } = await normalize(image);
  return { type: "file", mediaType, data: bytes };
}

async function runImagesApi(req: ImageGenerateRequest, deps: ImagesDeps, call: ModelCall, warnings: ResolvedWarning[]): Promise<ImageGenerateResult> {
  const sources = editSources(req, warnings);
  const witness = IMAGE_WITNESS[req.connection.dialect === "openrouter" ? "openrouter-images" : "openai-images"];
  warnings.push(...imageFeatureWarnings(req.connection.model, witness, req));
  const files = await Promise.all(sources.map((image) => toImageFile(image, deps.normalize)));
  const mask = req.edit?.mask !== undefined && sources.length > 0 ? await toImageFile(req.edit.mask, deps.normalize) : undefined;
  let usage = generationUsageOf(undefined, undefined, null);
  const model = imageModelFor({
    ...call,
    translateResponse: async (response) => {
      if (!response.ok) {
        return response;
      }
      const bytes = await response.text();
      // ImageModelV4 drops the raw usage; this per-call normalized value settles before its result returns.
      usage = imageApiUsage(JSON.parse(bytes), response.headers, req.connection.dialect === "openrouter", resolvedScrubSet(req.connection));
      return new Response(bytes, { status: response.status, statusText: response.statusText, headers: response.headers });
    },
  });
  const result = await model.doGenerate({
    prompt: foldNegative(req.prompt, req.negativePrompt),
    n: req.n ?? DEFAULT_N,
    size: req.size !== undefined ? `${req.size.width}x${req.size.height}` : undefined,
    // The SDK model reports a ratio or seed it was handed as unsupported, so a field the wire drops is not handed over.
    aspectRatio: carries(witness, "aspectRatio") ? req.aspectRatio : undefined,
    seed: carries(witness, "seed") ? req.seed : undefined,
    files: files.length > 0 ? files : undefined,
    mask,
    providerOptions: {},
    abortSignal: req.signal,
  });
  const images: GeneratedImage[] = result.images.map((image) => ({
    url: undefined,
    base64: typeof image === "string" ? image : Buffer.from(image).toString("base64"),
    mediaType: PNG_MEDIA,
  }));
  warnings.push(...sdkWarnings(result.warnings));
  if (images.length === 0) {
    throw new ProviderError({ kind: "server", retryable: result.isRetryable ?? true, message: `${call.label}: image generation returned no images` });
  }
  // An endpoint may take `n` and still answer with fewer pictures; the room is told, same as a wire with no count channel.
  const asked = req.n ?? DEFAULT_N;
  if (images.length < asked) {
    warnings.push({ code: "image_count_dropped", message: `${req.connection.model}: asked for ${asked} images and the endpoint returned ${images.length}` });
  }
  return { images, model: req.connection.model, usage, warnings };
}

async function runChatModalities(req: ImageGenerateRequest, deps: ImagesDeps, call: ModelCall, warnings: ResolvedWarning[]): Promise<ImageGenerateResult> {
  const sources = editSources(req, warnings);
  if (req.edit?.mask !== undefined && sources.length > 0) {
    warnings.push({
      code: "image_edit_dropped",
      message: `${req.connection.model}: the chat-completions image wire has no inpaint-mask channel; the mask was dropped`,
    });
  }
  if (req.n !== undefined && req.n > 1) {
    warnings.push({ code: "image_count_dropped", message: `${req.connection.model}: the chat-completions image wire has no count channel; n was ignored` });
  }
  if (req.size !== undefined) {
    warnings.push({ code: "image_size_dropped", message: `${req.connection.model}: the chat-completions image wire has no size channel; size was ignored` });
  }
  const witness = IMAGE_WITNESS[req.connection.dialect === "openrouter" ? "openrouter-chat-modalities" : "chat-modalities"];
  warnings.push(...imageFeatureWarnings(req.connection.model, witness, req));
  const urls = await Promise.all(sources.map((image) => toImageUrl(image, deps.normalize)));
  // OpenRouter's chat completion takes the ratio in `image_config`, which no SDK option models, so it rides the body.
  const ratio = carries(witness, "aspectRatio") && req.aspectRatio !== undefined ? { [IMAGE_CONFIG_KEY]: { [ASPECT_RATIO_KEY]: req.aspectRatio } } : undefined;
  const model = languageModelFor({ ...call, replyImages: true, ...(ratio === undefined ? {} : { extraBody: { ...call.extraBody, ...ratio } }) });
  const result = await model.doGenerate({
    ...(carries(witness, "seed") && req.seed !== undefined ? { seed: req.seed } : {}),
    prompt: [
      {
        role: "user",
        content: [
          ...urls.map((url) => ({ type: "file" as const, mediaType: "image" as const, data: { type: "url" as const, url: new URL(url) } })),
          { type: "text", text: foldNegative(req.prompt, req.negativePrompt) },
        ],
      },
    ],
    abortSignal: req.signal,
  });
  const images = result.content.flatMap((part) => (part.type === "file" ? (generatedImageOf(part) ?? []) : []));
  if (images.length === 0) {
    throw new ProviderError({ kind: "server", retryable: true, message: `${call.label}: image generation returned no images` });
  }
  const measured = measuredCostOf(result.providerMetadata, result.usage.raw);
  const raw = imageResponseSchema.safeParse({ usage: result.usage.raw });
  const responseCache = req.connection.dialect === "openrouter" ? responseCacheOf(result.response?.headers, resolvedScrubSet(req.connection)) : undefined;
  const usage = normalizedImageUsage(raw.success ? raw.data.usage : null, true, measured, responseCache);
  return { images, model: req.connection.model, usage: { ...usage, servedModel: result.response?.modelId ?? null }, warnings };
}

// SECURITY: the image host receives the row's key, and only `builtinImageBaseUrl` names one, so a plugin, admin or
// Custom connection, even one on the same chat base URL, stays on its own base URL. The SDK joins a fixed path under
// this base, so no URL it builds leaves the base's origin. A redirect is followed (`configuredEndpointFetchFor` in
// packages/server/src/infra/network/egress.ts): the fetch drops `Authorization` on a cross-origin hop, so the bearer key
// stays, but a row's own credential header in `transport.headers` would be forwarded to the redirect's host.
function imageConnection(connection: ImageGenerateRequest["connection"]): ImageGenerateRequest["connection"] {
  const imageBase = builtinImageBaseUrl(connection.providerId);
  return imageBase === undefined ? connection : { ...connection, baseUrl: imageBase };
}

export async function runOpenAiCompatGenerateImage(req: ImageGenerateRequest, deps: ImagesDeps): Promise<ImageGenerateResult> {
  const { connection } = req;
  const label = `${connection.providerId} generateImage (${connection.model})`;
  const arm = connection.features.images ?? (connection.dialect === "openrouter" ? "chat-modalities" : undefined);
  if (arm === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: the connection's row declares no image-generation arm` });
  }
  const warnings: ResolvedWarning[] = [];
  const call: ModelCall = {
    connection: imageConnection(connection),
    deps: deps.transport,
    label,
    api: "generateImage",
    plan: null,
    prefillAllowed: false,
    templateThinking: undefined,
    templatePreserveReasoning: undefined,
    foldSameRole: false,
    replyImages: false,
    warnings,
    responseCache: { enabled: false },
  };
  try {
    return arm === "images-api" ? await runImagesApi(req, deps, call, warnings) : await runChatModalities(req, deps, call, warnings);
  } catch (err) {
    throw err instanceof ProviderError ? err : providerErrorFromHttp(err, label, resolvedScrubSet(connection));
  }
}

export type { ImagesDeps } from "#src/contract/openai-backend.ts";
