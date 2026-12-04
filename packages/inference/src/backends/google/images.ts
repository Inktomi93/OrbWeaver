import type { JSONObject, JSONValue, LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import type { GenerationCapability, GenerationUsage, ImageSizeTier, ResolvedWarning } from "@orb/contracts/inference";
import { acceptsImageEdit, IMAGE_SIZE_TIER_EDGE } from "@orb/contracts/inference";
import type { GoogleBackendDeps, ImageGenerateRequest, ImageGenerateResult } from "#contract";
import { generationOf, ProviderError } from "#contract";
import { providerErrorFromHttp } from "../http/error-classify.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { mediaFilePart } from "../v4/prompt.ts";
import { generationUsageOf, measuredCostOf, sdkWarnings } from "../v4/result.ts";
import { generatedImageOf } from "../v4/stream.ts";
import { createImageNormalizer, passthroughImageNormalizer, toImageUrl } from "../wire/image-normalize.ts";
import { carries, IMAGE_WITNESS, imageFeatureWarnings } from "../wire/image-witness.ts";
import { GOOGLE_KEY, googleModelId, googleProviderFor } from "./model.ts";
import { googleExtras } from "./options.ts";
import { googleBlocked } from "./refusal.ts";
import { googleServedModelOf, googleTokenDetailsOf, googleTokenUsageOf } from "./usage.ts";

function imageUsageOf(result: LanguageModelV4GenerateResult): GenerationUsage {
  const measured = measuredCostOf(result.providerMetadata, result.usage.raw);
  // The served model version is not on the result's `response.modelId` (the SDK fills it off the parsed
  // response and falls back to "", `@ai-sdk/google@4.0.102`'s image `doGenerate`); the raw body's own
  // `modelVersion` carries it.
  const servedModel = googleServedModelOf(result.response?.body);
  return {
    ...generationUsageOf(result.usage, servedModel ?? undefined, measured),
    ...googleTokenUsageOf(result.usage.raw),
    tokenDetails: googleTokenDetailsOf(result.usage.raw),
  };
}

export async function runGoogleGenerateImage(req: ImageGenerateRequest, deps: GoogleBackendDeps): Promise<ImageGenerateResult> {
  const { connection } = req;
  const label = `${connection.providerId} generateImage (${connection.model})`;
  const generation = generationOf(connection, label);
  if (!generation.output.modalities.includes("image")) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google connection cannot generate images" });
  }
  const warnings: ResolvedWarning[] = [];
  if (req.edit?.mask !== undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google image editing does not support masks" });
  }
  if (req.n !== undefined && req.n !== 1) {
    warnings.push({ code: "image_count_dropped", message: `${connection.model} generates one image response per request; n was ignored` });
  }
  const witness = IMAGE_WITNESS.google;
  warnings.push(...imageFeatureWarnings(connection.model, witness, req));
  const extras = googleExtras(connection, warnings);
  const imageConfig = imageConfigOf({ req, witness, generation, extra: extras["imageConfig"] });
  const imagesIn = imageSources(req, warnings);
  const normalize = deps.imageToPng === undefined ? passthroughImageNormalizer : createImageNormalizer(deps.imageToPng);
  try {
    const files = await Promise.all(imagesIn.map(async (image) => mediaFilePart({ kind: "image", url: await toImageUrl(image, normalize) })));
    const prompt = req.negativePrompt === undefined ? req.prompt : `${req.prompt}\nDo not include: ${req.negativePrompt}`;
    const result = await googleProviderFor({ connection, deps, label, api: "generateImage" })
      .chat(googleModelId(connection.model))
      .doGenerate({
        prompt: [
          ...(req.systemPrompt === undefined ? [] : [{ role: "system" as const, content: req.systemPrompt }]),
          { role: "user", content: [{ type: "text", text: prompt }, ...files] },
        ],
        ...seedOf(req, witness),
        providerOptions: {
          [GOOGLE_KEY]: {
            ...extras,
            responseModalities: ["TEXT", "IMAGE"],
            ...(imageConfig === undefined ? {} : { imageConfig }),
          },
        },
        abortSignal: req.signal,
      });
    warnings.push(...sdkWarnings(result.warnings));
    if (googleBlocked(result.finishReason)) {
      const reason = result.finishReason.raw ?? result.finishReason.unified;
      throw new ProviderError({ kind: "refused", retryable: false, message: `${label}: Google blocked image generation (${reason})` });
    }
    const images = result.content.flatMap((part) => (part.type === "file" ? (generatedImageOf(part) ?? []) : []));
    if (images.length === 0) {
      throw new ProviderError({ kind: "server", retryable: false, message: `${label}: image generation returned no images` });
    }
    return { images, model: connection.model, usage: imageUsageOf(result), warnings };
  } catch (err) {
    throw err instanceof ProviderError ? err : providerErrorFromHttp(err, label, resolvedScrubSet(connection));
  }
}

/** The call's `seed`, only when the request states one and the wire carries it. */
function seedOf(req: ImageGenerateRequest, witness: (typeof IMAGE_WITNESS)["google"]): { readonly seed?: number } {
  return carries(witness, "seed") && req.seed !== undefined ? { seed: req.seed } : {};
}

function imageSources(req: ImageGenerateRequest, warnings: ResolvedWarning[]): readonly (Uint8Array | string)[] {
  const generation = generationOf(req.connection);
  const edit = acceptsImageEdit(generation) ? req.edit : undefined;
  if (req.edit !== undefined && edit === undefined) {
    warnings.push({ code: "image_edit_dropped", message: "The model cannot edit images; generated from text" });
  }
  return [...(edit?.image === undefined ? [] : [edit.image]), ...(edit?.references ?? [])];
}

function isJsonObject(value: JSONValue | undefined): value is JSONObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface ImageConfigInput {
  readonly req: ImageGenerateRequest;
  readonly witness: (typeof IMAGE_WITNESS)["google"];
  readonly generation: GenerationCapability;
  readonly extra: JSONValue | undefined;
}

/** The picture's `imageConfig`, or none when the request states neither a ratio nor a size. The aspect ratio is the one
 *  the request states, else the one its pixel size has. An `imageSize` tier comes only from a pixel size and a model
 *  whose row lists tiers: the tier nearest the asked size by its geometric-mean side, so a 2:3 preset at 1024 by 1536
 *  stays on 1K instead of rounding up to 2K. It merges over the connection's own `imageConfig` extra, so the request wins
 *  only on the keys it names. A ratio the model's row does not list refuses here, before any request leaves. */
function imageConfigOf({ req, witness, generation, extra }: ImageConfigInput): JSONObject | undefined {
  const { size } = req;
  const stated = carries(witness, "aspectRatio") ? req.aspectRatio : undefined;
  const aspectRatio = stated ?? (size === undefined ? undefined : aspectRatioOf(size.width, size.height));
  if (aspectRatio === undefined) {
    return undefined;
  }
  const ratios = generation.image?.aspectRatios;
  if (ratios !== undefined && !ratios.includes(aspectRatio)) {
    const asked = stated !== undefined || size === undefined ? "" : ` (asked ${String(size.width)}x${String(size.height)})`;
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `${req.connection.model} takes no ${aspectRatio} aspect ratio${asked}; it takes ${ratios.join(", ")}`,
    });
  }
  const distance = (edge: number, tier: ImageSizeTier): number => Math.abs(Math.log(edge / IMAGE_SIZE_TIER_EDGE[tier]));
  const side = size === undefined ? undefined : Math.sqrt(size.width * size.height);
  const nearest = side === undefined ? undefined : generation.image?.sizes?.toSorted((a, b) => distance(side, a) - distance(side, b))[0];
  const own = isJsonObject(extra) ? extra : {};
  return nearest === undefined ? { ...own, aspectRatio } : { ...own, aspectRatio, imageSize: nearest };
}

function aspectRatioOf(width: number, height: number): string {
  let a = width;
  let b = height;
  while (b !== 0) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return `${width / a}:${height / a}`;
}
