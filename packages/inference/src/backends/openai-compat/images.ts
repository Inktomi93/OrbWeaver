// The `generateImage` task on the openai-compat wire. The image planner (`plan/media.ts`) picks the arm from the row and
// spells the request; this file sends it:
//   • `openai-images` — the SDK's `ImageModelV4.doGenerate` (OpenAI `/v1/images/generations` + `/edits`), base64
//     bytes back;
//   • `openrouter-images` — a plain POST to the router's `/images`, through `taskPostFetch` so the user's body
//     and the capture ride it as on every SDK route;
//   • `chat-modalities` and `openrouter-chat-modalities` — a chat `doGenerate` with `modalities: ["text","image"]`, the
//     pictures on the reply's `file` parts (the arm for image-output chat models with no images-API listing).

import type { ImageModelV4File } from "@ai-sdk/provider";
import type { ImageGenerationUsage, ResponseCache } from "@orb/contracts/inference";
import { builtinImageBaseUrl } from "@orb/contracts/inference";
import type { ImageInput } from "@orb/contracts/role-clients";
import { parseJsonText } from "@orb/kit/json";
import { z } from "zod";
import {
  fetchJson,
  notJsonReply,
  openAiPath,
  providerErrorOf,
  requestDeadline,
  resolvedScrubSet,
  responseCacheOf,
  scrubbedText,
  speaksResponseReplay,
} from "#backends/http";
import { generatedImageOf, generationUsageOf, replyBodyLimitOf, replyPriceOf, reportedCostOf, sdkWarnings } from "#backends/language-model";
import type { MeasuredCost } from "#backends/wire";
import type { GeneratedImage, ImageGenerateRequest, ImageGenerateResult, ReportedServedModel, ScrubbedWarning } from "#contract";
import { imageRequestTimeoutMs, ownText, ProviderError } from "#contract";
import { assertNever } from "#src/contract/errors.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { BASE64, CONTENT_FILTER_FINISH, imageUrlPart, PNG_MEDIA_TYPE, parseDataUrl } from "#src/contract/wire-vocabulary.ts";
import type { ImagePlan, ImageReplyAccounting, OpenAiCompatImagePlan } from "#src/plan/media.ts";
import { imageReplyAccounting, imageReplyOf, OPENAI_COMPAT_IMAGES, requireImagePlan, toImageUrl } from "#src/plan/media.ts";
import { NO_CHAT_BODY } from "#src/plan/turns.ts";
import type { ImagesDeps, ModelCall } from "./contract.ts";
import { imageModelFor, languageModelFor, routerHeadersOf, taskPostFetch } from "./model.ts";

const ROUTER_IMAGES_PATH = "/images";

// The reply's usage with its cost: OpenRouter's own cost when it reported one, nothing spent on a response-cache hit.
function imageUsage(
  accounting: ImageReplyAccounting,
  measured: MeasuredCost | null,
  responseCache: ResponseCache | undefined,
): ReportedServedModel<ImageGenerationUsage> {
  return {
    ...generationUsageOf(undefined, undefined, replyPriceOf(measured, responseCache)),
    ...accounting.tokens,
    ...(responseCache === undefined ? {} : { responseCache }),
  };
}

// The images API reply's accounting; the SDK still receives the original response. `spelling` is the arm's: the
// router's `/images` reports a chat completion's `prompt_tokens`, OpenAI's reports `input_tokens`.
function imageApiUsage(
  body: unknown,
  headers: Headers,
  reply: { readonly spelling: Parameters<typeof imageReplyAccounting>[1]; readonly connection: ImageGenerateRequest["connection"] },
): ReportedServedModel<ImageGenerationUsage> {
  const accounting = imageReplyAccounting(body, reply.spelling);
  const responseCache = speaksResponseReplay(reply.connection)
    ? responseCacheOf(Object.fromEntries(headers.entries()), resolvedScrubSet(reply.connection))
    : undefined;
  return imageUsage(accounting, reportedCostOf(accounting.usage), responseCache);
}

async function toImageFile(image: ImageInput, normalize: NormalizeImageBytes): Promise<ImageModelV4File> {
  if (typeof image === "string") {
    const parsed = parseDataUrl(image);
    if (parsed !== null) {
      return { type: "file", mediaType: parsed.mime, data: parsed.data };
    }
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`the images API takes image BYTES or a data URL, not a remote URL` });
  }
  const { bytes, mediaType } = await normalize(image);
  return { type: "file", mediaType, data: bytes };
}

const routerImagesResponseSchema = z.looseObject({ data: z.array(z.looseObject({ ["b64_json"]: z.string() })) });

// The router's own image route: a plain POST to `/images` taking the ratio, the seed and the edit sources as
// `input_references` beside the OpenAI fields, base64 bytes back. It takes no mask.
async function runRouterImages(
  plan: Extract<ImagePlan, { readonly wire: "openrouter-images" }>,
  req: ImageGenerateRequest,
  deps: ImagesDeps,
  call: ModelCall,
): Promise<ImageGenerateResult> {
  if (plan.mask !== undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${call.label}: the router's image route takes no mask` });
  }
  const { connection } = call;
  const { baseUrl } = connection;
  const references = await Promise.all(plan.sources.map(async (image) => imageUrlPart(await toImageUrl(image, deps.normalize))));
  const secrets = resolvedScrubSet(req.connection);
  const result = await fetchJson({
    fetch: taskPostFetch(call),
    now: deps.now,
    url: openAiPath(baseUrl, ROUTER_IMAGES_PATH),
    method: "POST",
    headers: routerHeadersOf(call, false),
    body: {
      model: connection.model,
      prompt: plan.prompt,
      n: plan.n,
      ...(plan.size === undefined ? {} : { size: plan.size }),
      ...(plan.aspectRatio === undefined ? {} : { ["aspect_ratio"]: plan.aspectRatio }),
      ...(plan.seed === undefined ? {} : { seed: plan.seed }),
      ...(references.length === 0 ? {} : { ["input_references"]: references }),
    },
    secrets,
    label: call.label,
    signal: req.signal,
    wire: connection.wire,
    successLimit: replyBodyLimitOf(call.api),
  });
  const parsed = routerImagesResponseSchema.parse(result.json);
  const reply = imageReplyOf(plan, {
    images: parsed.data.map((image): GeneratedImage => ({ url: undefined, base64: image["b64_json"], mediaType: PNG_MEDIA_TYPE })),
    label: call.label,
    model: req.connection.model,
  });
  return {
    images: reply.images,
    model: req.connection.model,
    usage: imageApiUsage(result.json, result.headers ?? new Headers(), { spelling: "prompt-completion", connection: req.connection }),
    warnings: [...plan.warnings, ...call.warnings, ...reply.warnings],
  };
}

async function runImagesApi(
  plan: Extract<ImagePlan, { readonly wire: "openai-images" }>,
  req: ImageGenerateRequest,
  deps: ImagesDeps,
  call: ModelCall,
): Promise<ImageGenerateResult> {
  const files = await Promise.all(plan.sources.map((image) => toImageFile(image, deps.normalize)));
  const mask = plan.mask === undefined ? undefined : await toImageFile(plan.mask, deps.normalize);
  let usage = generationUsageOf(undefined, undefined, null);
  const model = imageModelFor({
    ...call,
    translateResponse: async (response, readBody) => {
      if (!response.ok) {
        return response;
      }
      const bytes = await readBody(response, replyBodyLimitOf(call.api));
      const reply = parseJsonText(bytes);
      if (reply === undefined) {
        throw notJsonReply(call.label, response.status);
      }
      // ImageModelV4 drops the raw usage; this per-call normalized value settles before its result returns.
      usage = imageApiUsage(reply, response.headers, { spelling: "input-output", connection: req.connection });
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
      (image): GeneratedImage => ({
        url: undefined,
        base64: typeof image === "string" ? image : Buffer.from(image).toString(BASE64),
        mediaType: PNG_MEDIA_TYPE,
      }),
    ),
    label: call.label,
    model: req.connection.model,
  });
  return {
    images: reply.images,
    model: req.connection.model,
    usage,
    warnings: [...plan.warnings, ...call.warnings, ...sdkWarnings(result.warnings, resolvedScrubSet(call.connection)), ...reply.warnings],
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
  // A content-filtered reply is the vendor's refusal, never a server fault to retry; the same reading as Google's image path.
  if (result.finishReason.unified === CONTENT_FILTER_FINISH) {
    throw new ProviderError({
      kind: "refused",
      retryable: false,
      message: ownText`${call.label}: the model refused image generation (${scrubbedText(result.finishReason.raw ?? result.finishReason.unified, resolvedScrubSet(call.connection))})`,
    });
  }
  const reply = imageReplyOf(plan, {
    images: result.content.flatMap((part) => (part.type === "file" ? (generatedImageOf(part) ?? []) : [])),
    label: call.label,
    model: req.connection.model,
  });
  const responseCache = speaksResponseReplay(req.connection) ? responseCacheOf(result.response?.headers, resolvedScrubSet(req.connection)) : undefined;
  const usage = imageUsage(imageReplyAccounting({ usage: result.usage.raw }, "prompt-completion"), reportedCostOf(result.usage.raw), responseCache);
  return {
    images: reply.images,
    model: req.connection.model,
    usage: { ...usage, servedModel: result.response?.modelId === undefined ? null : scrubbedText(result.response.modelId, resolvedScrubSet(req.connection)) },
    warnings: [...plan.warnings, ...call.warnings, ...sdkWarnings(result.warnings, resolvedScrubSet(call.connection)), ...reply.warnings],
  };
}

// SECURITY: the image host receives the row's key, and only `builtinImageBaseUrl` names one, so a plugin, admin or
// Custom connection, even one on the same chat base URL, stays on its own base URL. The SDK joins a fixed path under
// this base, so no URL it builds leaves the base's origin. A redirect is followed (`configuredEndpointFetchFor` in
// packages/server/src/infra/network/egress.ts): the fetch drops `Authorization` on a cross-origin hop, but a row's own
// credential header in `transport.headers` would be forwarded to the redirect's host.
function imageConnection(connection: ImageGenerateRequest<"openai-compat">["connection"]): ImageGenerateRequest<"openai-compat">["connection"] {
  const imageBase = builtinImageBaseUrl(connection.providerId);
  return imageBase === undefined ? connection : { ...connection, baseUrl: imageBase };
}

function sendPlan(plan: OpenAiCompatImagePlan, req: ImageGenerateRequest, deps: ImagesDeps, call: ModelCall): Promise<ImageGenerateResult> {
  switch (plan.wire) {
    case "openai-images":
      return runImagesApi(plan, req, deps, call);
    case "openrouter-images":
      return runRouterImages(plan, req, deps, call);
    case "chat-modalities":
    case "openrouter-chat-modalities":
      return runChatModalities(plan, req, deps, call);
    default:
      return assertNever(plan, ownText`openai-compat sendPlan`);
  }
}

export async function runOpenAiCompatGenerateImage(req: ImageGenerateRequest<"openai-compat">, deps: ImagesDeps): Promise<ImageGenerateResult> {
  const { connection } = req;
  const label = ownText`${connection.providerId} generateImage (${connection.model})`;
  const plan = requireImagePlan(req, OPENAI_COMPAT_IMAGES);
  const warnings: ScrubbedWarning[] = [];
  const call: ModelCall = {
    connection: imageConnection(connection),
    deps: deps.transport,
    label,
    api: "generateImage",
    plan: null,
    chatBody: NO_CHAT_BODY,
    foldSameRole: false,
    replyImages: false,
    warnings,
    responseCache: { enabled: false },
  };
  const deadline = requestDeadline(req.signal, imageRequestTimeoutMs(connection.features), deps.scheduleTimeout);
  try {
    return await sendPlan(plan, { ...req, signal: deadline.signal }, deps, call);
  } catch (err) {
    throw providerErrorOf(err, label, connection, deps.now);
  } finally {
    deadline.dispose();
  }
}
