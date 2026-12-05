// The `generateImage` task on the Google wire. The image planner (`plan/media.ts`) spells the request; this file sends it
// as a generate-content call asking for an image response, with the plan's `imageConfig` merged over the connection's own.

import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
import type { JSONObject, JSONValue, LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import type { GenerationUsage } from "@orb/contracts/inference";
import type { GoogleBackendDeps, ImageGenerateRequest, ImageGenerateResult } from "#contract";
import { mediaPart, ProviderError } from "#contract";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import type { GoogleImagePlan } from "#src/plan/media.ts";
import { GOOGLE_IMAGES, imageNormalizerFor, imageReplyOf, requireImagePlan, toImageUrl } from "#src/plan/media.ts";
import { providerErrorFromHttp } from "../http/error-classify.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { generationUsageOf, measuredCostOf, sdkWarnings } from "../v4/result.ts";
import { generatedImageOf } from "../v4/stream.ts";
import { googleModelId, googleProviderFor } from "./model.ts";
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

function isJsonObject(value: JSONValue | undefined): value is JSONObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The plan's `imageConfig` over the connection's own `imageConfig` extra, so the request wins only on the keys it names. */
function imageConfigOf(plan: GoogleImagePlan, extra: JSONValue | undefined): JSONObject | undefined {
  if (plan.imageConfig === undefined) {
    return undefined;
  }
  return { ...(isJsonObject(extra) ? extra : {}), ...(plan.imageConfig satisfies GoogleLanguageModelOptions["imageConfig"]) };
}

export async function runGoogleGenerateImage(req: ImageGenerateRequest, deps: GoogleBackendDeps): Promise<ImageGenerateResult> {
  const { connection } = req;
  const label = `${connection.providerId} generateImage (${connection.model})`;
  const plan = requireImagePlan(req, GOOGLE_IMAGES);
  const warnings = [...plan.warnings];
  const extras = googleExtras(connection, warnings);
  const imageConfig = imageConfigOf(plan, extras["imageConfig"]);
  const normalize = imageNormalizerFor(deps.imageToPng);
  try {
    const files = await Promise.all(plan.sources.map(async (image) => mediaPart({ kind: "image", url: await toImageUrl(image, normalize) })));
    const result = await googleProviderFor({ connection, deps, label, api: "generateImage" })
      .chat(googleModelId(connection.model))
      .doGenerate({
        prompt: [{ role: "user", content: [{ type: "text", text: plan.prompt }, ...files] }],
        ...(plan.seed === undefined ? {} : { seed: plan.seed }),
        providerOptions: {
          [PROVIDER_OPTIONS_KEY.google]: {
            ...extras,
            ...({ responseModalities: ["TEXT", "IMAGE"] } satisfies GoogleLanguageModelOptions),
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
    const reply = imageReplyOf(plan, {
      images: result.content.flatMap((part) => (part.type === "file" ? (generatedImageOf(part) ?? []) : [])),
      label,
      model: connection.model,
      retryable: false,
    });
    return { images: reply.images, model: connection.model, usage: imageUsageOf(result), warnings: [...warnings, ...reply.warnings] };
  } catch (err) {
    throw err instanceof ProviderError ? err : providerErrorFromHttp(err, label, resolvedScrubSet(connection));
  }
}
