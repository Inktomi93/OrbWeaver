// The `generateImage` task on the openai-compat wire. The image planner (`plan/media.ts`) picks the arm from the row and
// spells the request; this file sends it:
//   • `images-api` — the SDK's `ImageModelV4.doGenerate` (OpenAI `/v1/images/generations` + `/edits`,
//     OpenRouter `/images`), base64 bytes back;
//   • `chat-modalities` — a chat `doGenerate` with `modalities: ["text","image"]`, the pictures on the reply's
//     `file` parts (the arm for image-output CHAT models with no images-API listing).

import type { ImageModelV4File } from "@ai-sdk/provider";
import type { GenerationUsage, ResolvedWarning, ResponseCache } from "@orb/contracts/inference";
import { builtinImageBaseUrl } from "@orb/contracts/inference";
import type { ImageInput } from "@orb/contracts/role-clients";
import type { GeneratedImage, ImageGenerateRequest, ImageGenerateResult, ProviderScrubSet } from "#contract";
import { ProviderError } from "#contract";
import { assertNever } from "#src/contract/errors.ts";
import type { ImagesDeps, ModelCall } from "#src/contract/openai-backend.ts";
import type { MeasuredCost } from "#src/contract/v4.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import type { ImagePlan, ImageReplyAccounting } from "#src/plan/media.ts";
import { imageReplyAccounting, imageReplyOf, requireImagePlan, toImageUrl } from "#src/plan/media.ts";
import { providerErrorFromHttp } from "../http/error-classify.ts";
import { responseCacheOf } from "../http/response-cache.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { generationUsageOf, measuredCostOf, rawMeasuredOpenRouterCostOf, sdkWarnings } from "../v4/result.ts";
import { generatedImageOf } from "../v4/stream.ts";
import { imageModelFor, languageModelFor } from "./model.ts";

const OPENAI_COMPAT_IMAGE_WIRES = ["openai-images", "openrouter-images", "chat-modalities", "openrouter-chat-modalities"] as const;
type OpenAiCompatImagePlan = Extract<ImagePlan, { readonly wire: (typeof OPENAI_COMPAT_IMAGE_WIRES)[number] }>;

const PNG_MEDIA = "image/png";
const DATA_URL_RE = /^data:(?<mime>[^;,]+);base64,(?<data>.*)$/su;

/** The reply's usage with its cost: OpenRouter's own cost when it reported one, nothing spent on a response-cache hit. */
function imageUsage(accounting: ImageReplyAccounting, measured: MeasuredCost | null, responseCache: ResponseCache | undefined): GenerationUsage {
  const cost = measured ?? (responseCache?.status === "hit" ? { costUsd: 0, costDetails: { totalUsd: 0 } } : null);
  return {
    ...generationUsageOf(undefined, undefined, cost),
    ...accounting.tokens,
    ...(responseCache === undefined ? {} : { responseCache }),
  };
}

/** The images API reply's accounting; the SDK still receives the original response. */
function imageApiUsage(body: unknown, headers: Headers, openrouter: boolean, secrets: ProviderScrubSet): GenerationUsage {
  // OpenRouter's `/images` reports a chat completion's `prompt_tokens`; OpenAI's reports `input_tokens`.
  const accounting = imageReplyAccounting(body, openrouter ? "prompt-completion" : "input-output");
  return imageUsage(
    accounting,
    openrouter ? rawMeasuredOpenRouterCostOf(accounting.usage) : null,
    openrouter ? responseCacheOf(Object.fromEntries(headers.entries()), secrets) : undefined,
  );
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

async function runImagesApi(
  plan: Extract<ImagePlan, { readonly wire: "openai-images" | "openrouter-images" }>,
  req: ImageGenerateRequest,
  deps: ImagesDeps,
  call: ModelCall,
): Promise<ImageGenerateResult> {
  const files = await Promise.all(plan.sources.map((image) => toImageFile(image, deps.normalize)));
  const mask = plan.mask === undefined ? undefined : await toImageFile(plan.mask, deps.normalize);
  const openrouter = plan.wire === "openrouter-images";
  let usage = generationUsageOf(undefined, undefined, null);
  const model = imageModelFor({
    ...call,
    translateResponse: async (response) => {
      if (!response.ok) {
        return response;
      }
      const bytes = await response.text();
      // ImageModelV4 drops the raw usage; this per-call normalized value settles before its result returns.
      usage = imageApiUsage(JSON.parse(bytes), response.headers, openrouter, resolvedScrubSet(req.connection));
      return new Response(bytes, { status: response.status, statusText: response.statusText, headers: response.headers });
    },
  });
  const result = await model.doGenerate({
    prompt: plan.prompt,
    n: plan.n,
    size: plan.size,
    aspectRatio: plan.aspectRatio,
    seed: plan.seed,
    files: files.length > 0 ? files : undefined,
    mask,
    providerOptions: {},
    abortSignal: req.signal,
  });
  const reply = imageReplyOf(plan, {
    images: result.images.map(
      (image): GeneratedImage => ({ url: undefined, base64: typeof image === "string" ? image : Buffer.from(image).toString("base64"), mediaType: PNG_MEDIA }),
    ),
    label: call.label,
    model: req.connection.model,
    retryable: result.isRetryable ?? true,
  });
  return {
    images: reply.images,
    model: req.connection.model,
    usage,
    warnings: [...plan.warnings, ...call.warnings, ...sdkWarnings(result.warnings), ...reply.warnings],
  };
}

async function runChatModalities(
  plan: Extract<ImagePlan, { readonly wire: "chat-modalities" | "openrouter-chat-modalities" }>,
  req: ImageGenerateRequest,
  deps: ImagesDeps,
  call: ModelCall,
): Promise<ImageGenerateResult> {
  const urls = await Promise.all(plan.sources.map((image) => toImageUrl(image, deps.normalize)));
  const model = languageModelFor({
    ...call,
    replyImages: true,
    ...(plan.extraBody === undefined ? {} : { extraBody: { ...call.extraBody, ...plan.extraBody } }),
  });
  const result = await model.doGenerate({
    ...(plan.seed === undefined ? {} : { seed: plan.seed }),
    prompt: [
      {
        role: "user",
        content: [
          ...urls.map((url) => ({ type: "file" as const, mediaType: "image" as const, data: { type: "url" as const, url: new URL(url) } })),
          { type: "text", text: plan.prompt },
        ],
      },
    ],
    abortSignal: req.signal,
  });
  const reply = imageReplyOf(plan, {
    images: result.content.flatMap((part) => (part.type === "file" ? (generatedImageOf(part) ?? []) : [])),
    label: call.label,
    model: req.connection.model,
    retryable: true,
  });
  const responseCache = plan.wire === "openrouter-chat-modalities" ? responseCacheOf(result.response?.headers, resolvedScrubSet(req.connection)) : undefined;
  const usage = imageUsage(
    imageReplyAccounting({ usage: result.usage.raw }, "prompt-completion"),
    measuredCostOf(result.providerMetadata, result.usage.raw),
    responseCache,
  );
  return {
    images: reply.images,
    model: req.connection.model,
    usage: { ...usage, servedModel: result.response?.modelId ?? null },
    warnings: [...plan.warnings, ...call.warnings, ...reply.warnings],
  };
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

function sendPlan(plan: OpenAiCompatImagePlan, req: ImageGenerateRequest, deps: ImagesDeps, call: ModelCall): Promise<ImageGenerateResult> {
  switch (plan.wire) {
    case "openai-images":
    case "openrouter-images":
      return runImagesApi(plan, req, deps, call);
    case "chat-modalities":
    case "openrouter-chat-modalities":
      return runChatModalities(plan, req, deps, call);
    default:
      return assertNever(plan, "openai-compat sendPlan");
  }
}

export async function runOpenAiCompatGenerateImage(req: ImageGenerateRequest, deps: ImagesDeps): Promise<ImageGenerateResult> {
  const { connection } = req;
  const label = `${connection.providerId} generateImage (${connection.model})`;
  const plan = requireImagePlan(req, OPENAI_COMPAT_IMAGE_WIRES);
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
    return await sendPlan(plan, req, deps, call);
  } catch (err) {
    throw err instanceof ProviderError ? err : providerErrorFromHttp(err, label, resolvedScrubSet(connection));
  }
}

export type { ImagesDeps } from "#src/contract/openai-backend.ts";
