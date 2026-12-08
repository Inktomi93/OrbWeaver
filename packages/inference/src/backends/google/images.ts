// The `generateImage` task on the Google wire. The image planner (`plan/media.ts`) spells the request; this file sends it
// as a generate-content call asking for an image response, with the plan's `imageConfig` merged over the connection's own.

import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
import type { JSONObject, JSONValue, LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import type { ImageGenerationUsage } from "@orb/contracts/inference";
import { providerErrorFromHttp, resolvedScrubSet } from "#backends/http";
import type { GoogleBackendDeps, ImageGenerateRequest, ImageGenerateResult } from "#contract";
import { mediaPart, ProviderError } from "#contract";
import { isJsonObject } from "#src/contract/wire.ts";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import type { GoogleImagePlan } from "#src/plan/media.ts";
import { GOOGLE_IMAGES, imageNormalizerFor, imageReplyOf, requireImagePlan, toImageUrl } from "#src/plan/media.ts";
import { generationUsageOf, reportedCostOf, sdkWarnings } from "../language-model/result.ts";
import { generatedImageOf } from "../language-model/stream.ts";
import { googleModelId, googleProviderFor } from "./model.ts";
import { GOOGLE_TEXT_AND_IMAGE_MODALITIES, googleExtras } from "./options.ts";
import { googleBlocked } from "./refusal.ts";
import { googleServedModelOf, googleTokenDetailsOf, googleTokenUsageOf } from "./usage.ts";

function imageUsageOf(result: LanguageModelV4GenerateResult): ImageGenerationUsage {
  const measured = reportedCostOf(result.usage.raw);
  // The served model version is not on the result's `response` (`@ai-sdk/google@4.0.133`'s language `doGenerate`
  // sets only `response.id`, leaving the model id unset); the raw body's own `modelVersion` carries it.
  const servedModel = googleServedModelOf(result.response?.body);
  return {
    ...generationUsageOf(result.usage, servedModel ?? undefined, measured),
    ...googleTokenUsageOf(result.usage.raw),
    tokenDetails: googleTokenDetailsOf(result.usage.raw),
  };
}

/** The plan's `imageConfig` over the connection's own `imageConfig` extra, so the request wins only on the keys it names. */
function imageConfigOf(plan: GoogleImagePlan, extra: JSONValue | undefined): JSONObject | undefined {
  if (plan.imageConfig === undefined) {
    return undefined;
  }
  return { ...(isJsonObject(extra) ? extra : {}), ...(plan.imageConfig satisfies GoogleLanguageModelOptions["imageConfig"]) };
}

export async function runGoogleGenerateImage(req: ImageGenerateRequest<"google-generative-ai">, deps: GoogleBackendDeps): Promise<ImageGenerateResult> {
  const { connection } = req;
  const label = `${connection.providerId} generateImage (${connection.model})`;
  const plan = requireImagePlan(req, GOOGLE_IMAGES);
  const warnings = [...plan.warnings];
  const extras = googleExtras(connection);
  const imageConfig = imageConfigOf(plan, extras["imageConfig"]);
  const normalize = imageNormalizerFor(deps.imageToPng);
  try {
    const files = await Promise.all(plan.sources.map(async (image) => mediaPart({ kind: "image", url: await toImageUrl(image, normalize) })));
    const result = await googleProviderFor({ connection, deps, label, api: "generateImage", warnings })
      .chat(googleModelId(connection.model))
      .doGenerate({
        prompt: [{ role: "user", content: [{ type: "text", text: plan.prompt }, ...files] }],
        ...(plan.seed === undefined ? {} : { seed: plan.seed }),
        providerOptions: {
          [PROVIDER_OPTIONS_KEY.google]: {
            ...extras,
            ...({ responseModalities: [...GOOGLE_TEXT_AND_IMAGE_MODALITIES] } satisfies GoogleLanguageModelOptions),
            ...(imageConfig === undefined ? {} : ({ imageConfig } satisfies Partial<GoogleLanguageModelOptions>)),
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
    throw err instanceof ProviderError ? err : providerErrorFromHttp(err, label, { secrets: resolvedScrubSet(connection), wire: connection.wire });
  }
}
