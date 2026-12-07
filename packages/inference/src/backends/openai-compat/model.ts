// The MODEL FACTORY — one `LanguageModelV4` / `EmbeddingModelV4` / `ImageModelV4` per CALL, built from the
// resolved connection through the transport package its provider row names (`dialect`). Per call, not
// per connection: the `transformRequestBody` / `wrapFetch` hooks close over THIS call's plan, warnings sink,
// chat id and capture context, and an SDK provider object is a handful of closures — there is nothing to
// cache. The dialect `Record` is the exhaustive map (a new dialect is a compile error here). A row
// whose folded `features.nativeChat` names a server's own chat route takes that route's chat model from the native
// `Record` (also exhaustive), which keeps the transport package and translates its
// chat calls (`ollama-native.ts`).
//
// FORBIDDEN: a factory `name` other than the connection's exact registry id. It is not a label — the SDK
// derives `provider` as `${name}.${modelType}` (`getCommonModelConfig`) and reads `providerOptionsName` off
// `provider.split(".")[0].trim()` (`@ai-sdk/openai-compatible@3.0.100`), and files `providerMetadata` under
// whichever key that resolves to. A shared literal or a pretty name silently orphans the bag our result
// mapper reads (`drain.providerMetadata?.[ctx.providerMetadataKey]`, `language-model/result.ts`, whose key each runner
// derives from `providerOptionsKey`), and the same footgun exists on the anthropic wire (`getProviderOptionsName`,
// `@ai-sdk/anthropic@4.0.115`).

import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { EmbeddingModelV4, ImageModelV4, LanguageModelV4 } from "@ai-sdk/provider";

import type { CachePolicy, Dialect, NativeChatApi, ProviderId } from "@orb/contracts/inference";
import { SETTABLE_WINDOW_FLOOR } from "@orb/contracts/inference";
import type { IntentEffortLevel } from "@orb/contracts/preset";
import { wrapLanguageModel } from "ai";
import {
  authHeaders,
  BEARER_HEADER,
  cachePolicyContextOf,
  openAiPath,
  resolvedScrubSet,
  responseCacheHeaders,
  speaksResponseReplay,
  withoutEmptyKeyHeader,
} from "#backends/http";
import type { MetadataTable } from "#backends/wire";
import { upstreamEchoOf, VENDOR_METADATA_WITNESS, withResponsesLogprobs } from "#backends/wire";
import type { Resolved } from "#contract";
import { ProviderError } from "#contract";
import type { ModelCall, ShapeArgs } from "#src/contract/openai-backend.ts";
import type { WrapFetchArgs } from "#src/contract/v4.ts";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { resolveCachePolicy } from "#src/plan/cache.ts";
import { samplerBodyKeys } from "#src/plan/sampling.ts";
import { captureOf, wrapFetch } from "../language-model/fetch.ts";
import { applyRowExtras, ownedBodyKeysOf, shapeOutboundBody } from "./body.ts";
import { fromOllamaChat, ollamaNativeFetch, toOllamaChat } from "./ollama-native.ts";
import type { ChatDeltaHandling } from "./raw-tap.ts";
import { COMPATIBLE_DELTA_HANDLING, OPENAI_DELTA_HANDLING, ROUTER_DELTA_HANDLING } from "./raw-tap.ts";
import { responsesFrameStream } from "./responses-dialect.ts";
import { routerFramesMiddleware } from "./router-frames.ts";
import { systemFingerprintExtractor } from "./system-fingerprint.ts";
import { thinkTagMiddleware } from "./think-tags.ts";
import { openAiCompatConvertUsage } from "./usage.ts";

const ROUTER_REFERER_HEADER = "HTTP-Referer";
const ROUTER_TITLE_HEADER = "X-OpenRouter-Title";

function shapeArgs(call: ModelCall): ShapeArgs {
  return {
    plan: call.plan,
    features: call.connection.features,
    extras: call.connection.extras,
    transport: call.connection.transport,
    chatBody: call.chatBody,
    foldSameRole: call.foldSameRole,
    replyImages: call.replyImages,
    imageDetail: call.imageDetail,
    warnings: call.warnings,
    cacheMarkers: call.cacheMarkers,
    // The resolved prefix plan names the marker spelling; a call with no plan sends no markers.
    cacheFormat: call.cachePolicy?.prefix.format ?? undefined,
  };
}

/** The {@link ModelCall.api} an embeddings call names. */
export const EMBED_API = "embed";

function fetchArgs(call: ModelCall, shapeBody: WrapFetchArgs["shapeBody"]): WrapFetchArgs {
  const { connection, deps } = call;
  return {
    // Every factory here writes a key line from its `apiKey`, which is `""` on a row that holds no key.
    fetch: withoutEmptyKeyHeader(deps.fetch, BEARER_HEADER),
    secrets: resolvedScrubSet(connection),
    label: call.label,
    responseMap: connection.transport?.responseMap,
    reasoningKeys: connection.features.reasoningKeys,
    upstreamEcho: upstreamEchoOf(connection),
    shapeBody,
    translateResponse: call.translateResponse,
    capture: captureOf(deps, call),
  };
}

/** The fetch a task's own JSON POST rides when no SDK model builds it (the router's `/images`, rerank, image embed): the
 *  user's body and the row's `includeBody`/`excludeBody` over the built body (D311), the host pin and the wire capture,
 *  as on every SDK route. The reply is no chat body, so no chat-reply reshape runs on it. */
export function taskPostFetch(call: ModelCall): typeof fetch {
  const args = shapeArgs(call);
  return wrapFetch({
    ...fetchArgs(call, (body) => applyRowExtras(body, args)),
    responseMap: undefined,
    reasoningKeys: undefined,
  });
}

/** The key `@ai-sdk/openai` reads its `providerOptions` from and files its vendor metadata under; it takes no
 *  overridable `name`, so every row it builds shares this one. */

/** The `providerOptions` key the openai-compatible SDK reads for a provider named `name`. The SDK
 *  accepts BOTH the raw name and its camel form, but pushes a `deprecated` warning on EVERY call when the
 *  raw form differs and is the one present (`warnIfDeprecatedProviderOptionsKey`,
 *  `@ai-sdk/openai-compatible@3.0.100`) — and our provider ids are hyphenated (`custom-openai`, `lm-studio`). The camel form is
 *  the non-deprecated spelling, so it is the only one we write. */
function providerOptionsKey(providerId: ProviderId): string {
  return providerId.replace(/[_-]([a-z])/gu, (_match, letter: string) => letter.toUpperCase());
}

/** The key a chat route's `providerOptions` are written under and its vendor metadata is read back from, as the
 *  route's transport package states it. */
export function sdkKeyOf(connection: Pick<Resolved, "providerId" | "dialect">): string {
  return TRANSPORTS[connection.dialect].sdkKey(connection.providerId);
}

/** What the route's transport package decides beyond its models: which option builder writes a chat turn, and where
 *  the vendor fingerprint is read. */
export function transportFactsOf(connection: Pick<Resolved, "dialect">): Pick<Transport, "chatOptions" | "fingerprint" | "deltaHandling" | "metadataFields"> {
  const { chatOptions, fingerprint, deltaHandling, metadataFields } = TRANSPORTS[connection.dialect];
  return { chatOptions, fingerprint, deltaHandling, metadataFields };
}

/** The row's base URL, which the resolve guarantees for an HTTP wire; a `null` here is an operator error. */
function baseUrlOf(call: ModelCall): string {
  const baseUrl = call.connection.baseUrl;
  if (baseUrl === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${call.label}: the connection carries no base URL` });
  }
  return baseUrl;
}

/** The chat base for this call: the resolved route's base URL, its own path already joined by the resolve. */
function chatBaseOf(call: ModelCall): string {
  return openAiPath(baseUrlOf(call), "");
}

interface Transport {
  readonly language: (call: ModelCall) => LanguageModelV4;
  readonly embedding: (call: ModelCall) => EmbeddingModelV4;
  readonly image: (call: ModelCall) => ImageModelV4;
  /** The `providerOptions` key: the vendor package's fixed one, or the row's camel id for the compatible package. */
  readonly sdkKey: (providerId: ProviderId) => string;
  /** `openai`: the vendor package models the turn's options natively. `compatible`: the compatible body carries them. */
  readonly chatOptions: "openai" | "compatible";
  /** `raw-chunk`: the package's chunk schema models no `system_fingerprint`, so the raw tap reads it. `extractor`: the
   *  compatible package's metadata hook files it. */
  readonly fingerprint: "raw-chunk" | "extractor";
  /** What the package's chat chunk schema does with each delta key, for the raw tap's witness. */
  readonly deltaHandling: ChatDeltaHandling;
  /** The verdict table of the bag the package files for a chat completion, for the fold's witness. */
  readonly metadataFields: MetadataTable;
}

function openAiCompatibleProvider(call: ModelCall): ReturnType<typeof createOpenAICompatible> {
  return compatibleProvider(call, authHeaders(call.connection.credential.secret, call.connection.transport?.headers), true);
}

/** `includeUsage` asks for the stream's usage frame (`stream_options.include_usage`); a transport whose server sends
 *  usage on every response leaves it off. */
function compatibleProvider(call: ModelCall, headers: Record<string, string>, includeUsage: boolean): ReturnType<typeof createOpenAICompatible> {
  const { connection } = call;
  const args = shapeArgs(call);
  const withExtra = (body: Record<string, unknown>): Record<string, unknown> => shapeOutboundBody({ ...body, ...(call.extraBody ?? {}) }, args);
  // The package's embedding model runs no `transformRequestBody`, so an embed's call fields and the user's body ride
  // the fetch seam; the chat and image models run the hook below.
  const embedBody =
    call.api === EMBED_API
      ? (body: Record<string, unknown>): Record<string, unknown> => applyRowExtras({ ...body, ...(call.extraBody ?? {}) }, args)
      : undefined;
  return createOpenAICompatible({
    name: connection.providerId,
    baseURL: chatBaseOf(call),
    headers,
    fetch: wrapFetch(fetchArgs(call, embedBody)),
    includeUsage,
    // The vendor's raw frame → our usage axes (the SDK drops `cache_write_tokens` and zero-coerces
    // absent axes; `usage.ts` states the reading and the null-vs-zero discipline).
    convertUsage: openAiCompatConvertUsage,
    // The structured plan decides whether a response format rides; the SDK must never downgrade one itself.
    supportsStructuredOutputs: true,
    // Structured tool results ride as parts instead of being JSON-stringified into `content` (the
    // `supportsMultiPartToolContent` flag of `convertToOpenAICompatibleChatMessages`, default `false`,
    // `@ai-sdk/openai-compatible@3.0.100`). Inert for our history today — `language-model/prompt.ts`'s tool-result arm
    // emits only `text`/`error-text` tool outputs, so the `content` arm this gates is unreachable — and correct
    // the moment a `content` output exists, since a stringified array is not what a multi-part-tolerant
    // endpoint should receive.
    supportsMultiPartToolContent: true,
    transformRequestBody: withExtra,
    // The response schema strips `system_fingerprint` before the drain can see it, so it rides the SDK's own
    // extractor hook, filed under the key the fold reads back (`system-fingerprint.ts`, `providerOptionsKey`).
    metadataExtractor: systemFingerprintExtractor(providerOptionsKey(connection.providerId)),
  });
}

/** The window a native row sends as `num_ctx`: the resolved capability's, so the server runs what the fit
 *  budgets against, never below the floor a settable route holds a preset value to (a guessed window takes the preset's
 *  number as given for budgeting, but a server window that small only truncates the prompt). */
function nativeWindow(call: ModelCall): number | undefined {
  const capability = call.connection.capability;
  return capability.kind === "generation" ? Math.max(capability.generation.context.window, SETTABLE_WINDOW_FLOOR) : undefined;
}

/** A row whose folded `features.nativeChat` is `ollama` (D310): the same SDK and the same body shaping, with
 *  the request translated to `/api/chat` in `shapeBody` (so the capture holds the native body) and the reply
 *  translated back underneath `wrapFetch`. */
function ollamaNativeProvider(call: ModelCall): ReturnType<typeof createOpenAICompatible> {
  const { connection, deps } = call;
  const baseUrl = baseUrlOf(call);
  const args = shapeArgs(call);
  const withExtra = (body: Record<string, unknown>): Record<string, unknown> => shapeOutboundBody({ ...body, ...(call.extraBody ?? {}) }, args);
  const samplerKeys = samplerBodyKeys(connection.features);
  const userOwned = ownedBodyKeysOf(args);
  const toNative = (body: Record<string, unknown>): Record<string, unknown> => {
    const native = toOllamaChat(body, {
      numCtx: nativeWindow(call),
      samplerKeys,
      label: call.label,
      think: call.chatBody.nativeThink,
      userOwned,
      keepAlive: connection.features.keepAlive,
      numBatch: connection.features.numBatch,
      warnings: call.warnings,
    });
    call.onNativeBody?.(native);
    return native;
  };
  return createOpenAICompatible({
    name: connection.providerId,
    baseURL: openAiPath(baseUrl, ""),
    headers: authHeaders(connection.credential.secret, connection.transport?.headers),
    fetch: wrapFetch({
      ...fetchArgs(call, toNative),
      fetch: ollamaNativeFetch(deps.fetch, { baseUrl }),
      translateResponse: (res) => fromOllamaChat(res, call.label),
    }),
    includeUsage: true,
    // The same usage reading as the chat factory: `fromOllamaChat` re-spells the native frame into the
    // OpenAI shape this hook reads, so both rows answer the same axes.
    convertUsage: openAiCompatConvertUsage,
    // The structured plan decides whether a response format rides; the SDK must never downgrade one itself.
    supportsStructuredOutputs: true,
    transformRequestBody: withExtra,
  });
}

function responsePolicyFor(call: ModelCall, responseReplaySupported: boolean): CachePolicy {
  if (call.cachePolicy !== undefined) {
    return call.cachePolicy;
  }
  const context = cachePolicyContextOf(call.connection, responseReplaySupported);
  const resolved = resolveCachePolicy({
    context: { ...context, promptSettings: { ...context.promptSettings, enabled: false } },
    preset: call.responseCacheSettings,
    request: call.responseCache,
  });
  call.warnings.push(...resolved.warnings);
  return resolved.plan;
}

/** The router transport: the compatible package's body and stream, with the router's attribution headers and its
 *  response-replay controls on every request. The router's own body fields ride the compatible body shaping, and the
 *  frames its schema strips are read by {@link routerFramesMiddleware}. The router documents `include_usage` as
 *  deprecated with no effect: usage rides every response (https://openrouter.ai/docs/cookbook/administration/usage-accounting). */
function routerProvider(call: ModelCall, responseReplaySupported: boolean): ReturnType<typeof createOpenAICompatible> {
  return compatibleProvider(call, routerHeadersOf(call, responseReplaySupported), false);
}

/** The headers every request on the router transport carries: the key, the router's attribution pair and the call's
 *  response-replay controls over the row's own headers. */
export function routerHeadersOf(call: ModelCall, responseReplaySupported: boolean): Record<string, string> {
  const { connection, deps } = call;
  // The plan's header set replaces the row's own replay headers, so a lifetime the plan dropped is not sent as typed.
  const headers = new Headers(
    responseCacheHeaders({
      configured: authHeaders(connection.credential.secret, connection.transport?.headers),
      plan: responsePolicyFor(call, responseReplaySupported),
    }),
  );
  headers.set(ROUTER_REFERER_HEADER, deps.app.url);
  headers.set(ROUTER_TITLE_HEADER, deps.app.name);
  return Object.fromEntries(headers);
}

/** The chat-completions route built by `@ai-sdk/openai`'s own chat model, for a row whose dialect is `openai`: the
 *  prompt-cache controls, a service tier and the other fields that model types ride `providerOptions.openai`, which the
 *  compatible package does not read. The body goes through the same row shaping as every other dialect's (`extras`,
 *  `includeBody`/`excludeBody`, the output-cap field), applied at the fetch seam because this factory has no
 *  `transformRequestBody` hook; the capture holds the shaped bytes. `apiKey: ""` keeps the factory off the server
 *  process's `OPENAI_API_KEY`, and the caller's own headers win the `Authorization` key. */
function openAiChatModel(call: ModelCall): LanguageModelV4 {
  const args = shapeArgs(call);
  const shapeBody = (body: Record<string, unknown>): Record<string, unknown> => shapeOutboundBody({ ...body, ...(call.extraBody ?? {}) }, args);
  return createOpenAI({
    baseURL: chatBaseOf(call),
    apiKey: call.connection.credential.secret ?? "",
    headers: authHeaders(call.connection.credential.secret, call.connection.transport?.headers),
    fetch: wrapFetch(fetchArgs(call, shapeBody)),
  }).chat(call.connection.model);
}

/** The `/responses` protocol on this wire (`apis.ts` revival ruling, `responses.ts` runner): the SAME
 *  URL convention as the chat transports (`openAiPath`, so the SDK POSTs `<base>/v1/responses` — the
 *  path DeepSeek serves) and the SAME wrapped fetch (capture, scrub, response-map). The SDK's
 *  own auth line is built from `apiKey`; an endpoint row has no secret, so the caller's own headers win
 *  the `Authorization` key (the SDK spreads `options.headers` last) and `apiKey: ""` only keeps the
 *  factory off the server process's `OPENAI_API_KEY` fallback. Per-call like every other factory here.
 *
 *  `reasoningEffort` closes one SDK gap at the body seam: the responses converter gates its whole
 *  `reasoning` arm on its OWN catalog (`getOpenAILanguageModelCapabilities`, over the SDK's model catalog),
 *  so for every off-catalog id on this wire an options-level `reasoning` is silently DROPPED from the
 *  body (in 4.0.130's dist, `isReasoningModel &&` gates the arm, and `forceReasoning` is the SDK's own switch for it). The shapeBody hook rides the
 *  field the SDK should have written — only when the SDK's own body carries no `reasoning` arm, so a
 *  catalog model that spelled its own is never touched, and the capture sees the final bytes.
 *
 *  The logprob ask rides the same seam: its `include` member joins the SDK's own list (the encrypted-reasoning one)
 *  rather than replacing it, which a flat `extraBody` key would. */
export function responsesModelFor(call: ModelCall, reasoningEffort: IntentEffortLevel | undefined, logprobs: number | undefined): LanguageModelV4 {
  const foldsRawReasoning = call.connection.features.responsesReasoningStream === "text";
  const args = shapeArgs(call);
  // The shape-agnostic row-body rules (`extras`, `includeBody`/`excludeBody`) carry on this route too —
  // everything else in `shapeOutboundBody` is chat-body shaped and would corrupt a Responses body.
  const shapeBody = (body: Record<string, unknown>): Record<string, unknown> => {
    const shaped = withResponsesLogprobs(applyRowExtras({ ...body, ...(call.extraBody ?? {}) }, args), logprobs);
    return reasoningEffort === undefined || shaped["reasoning"] !== undefined ? shaped : { ...shaped, reasoning: { effort: reasoningEffort } };
  };
  const rowHeaders = authHeaders(call.connection.credential.secret, call.connection.transport?.headers);
  return createOpenAI({
    baseURL: openAiPath(baseUrlOf(call), ""),
    apiKey: call.connection.credential.secret ?? "",
    // OpenRouter's response replay covers `/responses` (https://openrouter.ai/docs/guides/features/response-caching); its
    // plan's header set replaces the row's own replay headers, so a lifetime the plan dropped is not sent as typed.
    headers:
      speaksResponseReplay(call.connection) && call.cachePolicy !== undefined
        ? responseCacheHeaders({ configured: rowHeaders, plan: call.cachePolicy })
        : rowHeaders,
    fetch: wrapFetch({
      ...fetchArgs(call, shapeBody),
      // Every `/responses` route installs the frame guard (decision 18): the SDK's chunk union has a catch-all
      // that turns every unmapped type into an `unknown_chunk` it ignores. The TABLE's content is what differs per
      // spelling — a `text` row folds the raw-reasoning spelling onto the summary one, and every other row refuses
      // that spelling by name instead of letting the catch-all drop it. The capture keeps the bytes the server sent.
      translateResponse: responsesFrameStream(foldsRawReasoning ? "rewrite" : "guard"),
    }),
  }).responses(call.connection.model);
}

const COMPATIBLE_TRANSPORT: Transport = {
  language: (call) => openAiCompatibleProvider(call).chatModel(call.connection.model),
  embedding: (call) => openAiCompatibleProvider(call).embeddingModel(call.connection.model),
  image: (call) => openAiCompatibleProvider(call).imageModel(call.connection.model),
  sdkKey: providerOptionsKey,
  chatOptions: "compatible",
  fingerprint: "extractor",
  deltaHandling: COMPATIBLE_DELTA_HANDLING,
  metadataFields: VENDOR_METADATA_WITNESS.openaiCompatibleChat,
};

const TRANSPORTS: Record<Dialect, Transport> = {
  // Chat is the vendor's own model; embeddings and images keep the compatible package, whose permissive body the
  // `images-api` and embeddings routes already speak.
  openai: {
    ...COMPATIBLE_TRANSPORT,
    language: openAiChatModel,
    sdkKey: () => PROVIDER_OPTIONS_KEY.openai,
    chatOptions: "openai",
    fingerprint: "raw-chunk",
    deltaHandling: OPENAI_DELTA_HANDLING,
    metadataFields: VENDOR_METADATA_WITNESS.openaiChat,
  },
  "openai-compatible": COMPATIBLE_TRANSPORT,
  openrouter: {
    ...COMPATIBLE_TRANSPORT,
    deltaHandling: ROUTER_DELTA_HANDLING,
    // The router frames file their fields under the same key the compatible package files its own.
    metadataFields: { ...VENDOR_METADATA_WITNESS.openaiCompatibleChat, ...VENDOR_METADATA_WITNESS.openrouter },
    language: (call) =>
      wrapLanguageModel({
        model: routerProvider(call, true).chatModel(call.connection.model),
        middleware: routerFramesMiddleware({ route: call.connection.route, warnings: call.warnings }),
      }),
    embedding: (call) => routerProvider(call, true).embeddingModel(call.connection.model),
    image: (call) => routerProvider(call, false).imageModel(call.connection.model),
  },
};

/** The chat model each native chat route sends through in place of the dialect's; `null` keeps the dialect's. */
const NATIVE_CHAT_TRANSPORTS: Readonly<Record<NativeChatApi, Transport["language"] | null>> = {
  ollama: (call) => ollamaNativeProvider(call).chatModel(call.connection.model),
  none: null,
};

export function languageModelFor(call: ModelCall): LanguageModelV4 {
  const language = NATIVE_CHAT_TRANSPORTS[call.connection.features.nativeChat] ?? TRANSPORTS[call.connection.dialect].language;
  const model = language(call);
  // A server with NO native reasoning field and an XML-shaped preset tag pair gets the SDK's stream-time
  // splitter. Empty list ⇒ the bare model, so every other row is byte-identical and
  // pays no wrapper (`wrapLanguageModel` with no middleware would still be a layer on every turn).
  const middleware = thinkTagMiddleware({ reasoningKeys: call.connection.features.reasoningKeys, tags: call.reasoningTags });
  return middleware.length === 0 ? model : wrapLanguageModel({ model, middleware });
}

export function embeddingModelFor(call: ModelCall): EmbeddingModelV4 {
  return TRANSPORTS[call.connection.dialect].embedding(call);
}

export function imageModelFor(call: ModelCall): ImageModelV4 {
  return TRANSPORTS[call.connection.dialect].image(call);
}
