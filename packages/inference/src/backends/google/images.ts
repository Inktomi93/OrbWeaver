// The `generateImage` task on the Google wire. The image planner (`plan/media.ts`) spells the request; this file sends it
// as a generate-content call asking for an image response, with the plan's `imageConfig` merged over the connection's own.

import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
import type { JSONObject, JSONValue, LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import type { ImageGenerationUsage } from "@orb/contracts/inference";
import { providerErrorOf, requestDeadline, resolvedScrubSet, scrubbedText } from "#backends/http";
import { generatedImageOf, generationUsageOf, reportedCostOf, sdkWarnings } from "#backends/language-model";
import type { ImageGenerateRequest, ImageGenerateResult, ProviderScrubSet, ReportedServedModel } from "#contract";
import { imageRequestTimeoutMs, mediaPart, ownText, ProviderError } from "#contract";
import { googleModelId } from "#src/contract/google-model.ts";
import { isJsonObject } from "#src/contract/wire.ts";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import type { GoogleImagePlan } from "#src/plan/media.ts";
import { GOOGLE_IMAGES, imageNormalizerFor, imageReplyOf, requireImagePlan, toImageUrl } from "#src/plan/media.ts";
import type { GoogleBackendDeps } from "./contract.ts";
import { googleExtras } from "./extras.ts";
import { googleProviderFor } from "./model.ts";
import { GOOGLE_OPTION_KEY, GOOGLE_TEXT_AND_IMAGE_MODALITIES } from "./options.ts";
import { googleBlocked } from "./refusal.ts";
import { googleServedModelOf, googleTokenDetailsOf, googleTokenUsageOf } from "./usage.ts";

function imageUsageOf(result: LanguageModelV4GenerateResult, secrets: ProviderScrubSet): ReportedServedModel<ImageGenerationUsage> {
  const measured = reportedCostOf(result.usage.raw);
  // The SDK's `doGenerate` sets only `response.id` and leaves the model id unset, so the raw body's own `modelVersion`
  // carries the served model.
  const servedModel = googleServedModelOf(result.response?.body);
  return {
    ...generationUsageOf(result.usage, servedModel === null ? undefined : scrubbedText(servedModel, secrets), measured),
    ...googleTokenUsageOf(result.usage.raw),
    tokenDetails: googleTokenDetailsOf(result.usage.raw),
  };
}

// The plan's `imageConfig` over the connection's own `imageConfig` extra, so the request wins only on the keys it names.
function imageConfigOf(plan: GoogleImagePlan, extra: JSONValue | undefined): JSONObject | undefined {
  if (plan.imageConfig === undefined) {
    return undefined;
  }
  return { ...(isJsonObject(extra) ? extra : {}), ...(plan.imageConfig satisfies GoogleLanguageModelOptions["imageConfig"]) };
}

export async function runGoogleGenerateImage(req: ImageGenerateRequest<"google-generative-ai">, deps: GoogleBackendDeps): Promise<ImageGenerateResult> {
  const { connection } = req;
  const label = ownText`${connection.providerId} generateImage (${connection.model})`;
  const plan = requireImagePlan(req, GOOGLE_IMAGES);
  const warnings = [...plan.warnings];
  const extras = googleExtras(connection, warnings);
  const imageConfig = imageConfigOf(plan, extras[GOOGLE_OPTION_KEY.imageConfig]);
  const normalize = imageNormalizerFor(deps.imageToPng);
  const deadline = requestDeadline(req.signal, imageRequestTimeoutMs(connection.features), deps.scheduleTimeout);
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
            ...(imageConfig === undefined ? {} : ({ [GOOGLE_OPTION_KEY.imageConfig]: imageConfig } satisfies Partial<GoogleLanguageModelOptions>)),
          },
        },
        abortSignal: deadline.signal,
      });
    warnings.push(...sdkWarnings(result.warnings, resolvedScrubSet(connection)));
    if (googleBlocked(result.finishReason)) {
      const reason = result.finishReason.raw ?? result.finishReason.unified;
      throw new ProviderError({
        kind: "refused",
        retryable: false,
        message: ownText`${label}: Google blocked image generation (${scrubbedText(reason, resolvedScrubSet(connection))})`,
      });
    }
    const reply = imageReplyOf(plan, {
      images: result.content.flatMap((part) => (part.type === "file" ? (generatedImageOf(part) ?? []) : [])),
      label,
      model: connection.model,
    });
    return {
      images: reply.images,
      model: connection.model,
      usage: imageUsageOf(result, resolvedScrubSet(connection)),
      warnings: [...warnings, ...reply.warnings],
    };
  } catch (err) {
    throw providerErrorOf(err, label, connection, deps.now);
  } finally {
    deadline.dispose();
  }
}
