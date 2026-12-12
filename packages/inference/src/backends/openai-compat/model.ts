// The model factory: one `LanguageModelV4`, `EmbeddingModelV4` or `ImageModelV4` per call, built from the resolved
// connection through the transport package its provider row names (`dialect`). Per call, not per connection: the
// `transformRequestBody` and `wrapFetch` hooks close over this call's plan, warnings sink, chat id and capture context,
// and an SDK provider object is a handful of closures, so there is nothing to cache.
// The dialect `Record` is the exhaustive map, so a new dialect is a compile error here. A row whose folded
// `features.nativeChat` names a server's own chat route takes that route's chat model from the native `Record` (also
// exhaustive), which keeps the transport package and translates its chat calls (`ollama-native.ts`).
//
// FORBIDDEN: a factory `name` other than the connection's exact registry id. It is not a label: the SDK derives
// `provider` as `${name}.${modelType}` (`getCommonModelConfig`), reads `providerOptionsName` off
// `provider.split(".")[0].trim()`, and files `providerMetadata` under whichever key that resolves to. A shared literal
// or a pretty name silently orphans the bag our result mapper reads (`drain.providerMetadata?.[ctx.providerMetadataKey]`
// in `language-model/result.ts`, whose key each runner derives from `providerOptionsKey`). The anthropic wire has the
// same trap (`getProviderOptionsName`).

import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { EmbeddingModelV4, ImageModelV4, LanguageModelV4 } from "@ai-sdk/provider";

import type { CachePolicy, Dialect, NativeChatApi, ProviderId, ReasoningExecutionMode, Task } from "@orb/contracts/inference";
import { SETTABLE_WINDOW_FLOOR } from "@orb/contracts/inference";
import type { IntentEffortLevel } from "@orb/contracts/preset";
import { isPlainObject } from "@orb/kit/guards";
import { wrapLanguageModel } from "ai";
import {
  authHeaders,
  BEARER_HEADER,
  cachePolicyContextOf,
  openAiPath,
  resolvedScrubSet,
  responseCacheHeaders,
  responseReplaySupportedFor,
  speaksResponseReplay,
  withoutEmptyKeyHeader,
} from "#backends/http";
import type { WrapFetchArgs } from "#backends/language-model";
import { captureOf, replyBodyLimitOf, wrapFetch } from "#backends/language-model";
import type { MetadataTable } from "#backends/wire";
import { upstreamEchoOf, VENDOR_METADATA_WITNESS, withResponsesLogprobs } from "#backends/wire";
import type { Resolved } from "#contract";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { resolveCachePolicy } from "#src/plan/cache.ts";
import { samplerBodyKeys } from "#src/plan/sampling.ts";
import { userOwnedBodyKeys } from "#src/plan/turns.ts";
import { applyRowExtras, shapeOutboundBody } from "./body.ts";
import type { ModelCall, ShapeArgs } from "./contract.ts";
import { fromOllamaChat, ollamaNativeFetch, toOllamaChat } from "./ollama-native.ts";
import type { ChatDeltaHandling, FingerprintReader } from "./raw-tap.ts";
import { COMPATIBLE_DELTA_HANDLING, OPENAI_DELTA_HANDLING, ROUTER_DELTA_HANDLING } from "./raw-tap.ts";
import { responseMapTranslation } from "./response-map.ts";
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
export const EMBED_API = "embed" satisfies Task;

// A native route's own translation first, then the row's response map over the reply it produced.
function replyTranslation(native: WrapFetchArgs["translateResponse"], mapped: WrapFetchArgs["translateResponse"]): WrapFetchArgs["translateResponse"] {
  if (native === undefined || mapped === undefined) {
    return native ?? mapped;
  }
  return async (res, readBody) => await mapped(await native(res, readBody), readBody);
}

function fetchArgs(call: ModelCall, shapeBody: WrapFetchArgs["shapeBody"]): WrapFetchArgs {
  const { connection, deps } = call;
  return {
    // Every factory here writes a key line from its `apiKey`, which is `""` on a row that holds no key.
    fetch: withoutEmptyKeyHeader(deps.fetch, BEARER_HEADER),
    now: deps.now,
    secrets: resolvedScrubSet(connection),
    label: call.label,
    upstreamEcho: upstreamEchoOf(connection),
    shapeBody,
    translateResponse: replyTranslation(
      call.translateResponse,
      responseMapTranslation({ responseMap: connection.transport?.responseMap, reasoningKeys: connection.features.reasoningKeys, label: call.label }),
    ),
    capture: captureOf(deps, call),
    successLimit: replyBodyLimitOf(call.api),
  };
}

/** The fetch a task's own JSON POST rides when no SDK model builds it (the router's `/images`, rerank, image embed): the
 *  user's body and the row's `includeBody`/`excludeBody` over the built body (D311), the host pin and the wire capture,
 *  as on every SDK route. The reply is no chat body, so no chat-reply reshape runs on it. */
export function taskPostFetch(call: ModelCall): typeof fetch {
  const args = shapeArgs(call);
  return wrapFetch({ ...fetchArgs(call, (body) => applyRowExtras(body, args)), translateResponse: call.translateResponse });
}

/** The headers a task's own JSON POST sends, as its route's transport states them. */
export function taskHeadersOf(call: ModelCall): Record<string, string> {
  return TRANSPORTS[call.connection.dialect].headers(call);
}

// The `providerOptions` key the openai-compatible SDK reads for a provider named `name`. The SDK accepts both the raw
// name and its camel form, but warns `deprecated` on every call when the raw form differs and is the one present
// (`warnIfDeprecatedProviderOptionsKey`), and our provider ids are hyphenated (`custom-openai`, `lm-studio`). The camel
// form is the one we write.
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

// The body hook of a chat route: the call's own extra body laid over the SDK's, then the row's body shaping.
function shapedChatBody(call: ModelCall, args: ShapeArgs): (body: Record<string, unknown>) => Record<string, unknown> {
  return (body) => shapeOutboundBody({ ...body, ...(call.extraBody ?? {}) }, args);
}

// The chat base for this call: the resolved route's base URL, its own path already joined by the resolve.
function chatBaseOf(call: ModelCall): string {
  return openAiPath(call.connection.baseUrl, "");
}

interface Transport {
  readonly language: (call: ModelCall) => LanguageModelV4;
  readonly embedding: (call: ModelCall) => EmbeddingModelV4;
  readonly image: (call: ModelCall) => ImageModelV4;
  // The headers a task's own JSON POST carries (rerank, image embed): the key and the row's headers, and on the router
  // its attribution pair and replay controls.
  readonly headers: (call: ModelCall) => Record<string, string>;
  // The `providerOptions` key: the vendor package's fixed one, or the row's camel id for the compatible package.
  readonly sdkKey: (providerId: ProviderId) => string;
  // `openai`: the vendor package models the turn's options natively. `compatible`: the compatible body carries them.
  readonly chatOptions: "openai" | "compatible";
  // `raw-chunk`: the package's chunk schema models no `system_fingerprint`, so the raw tap reads it. `extractor`: the
  // compatible package's metadata hook files it.
  readonly fingerprint: FingerprintReader;
  // What the package's chat chunk schema does with each delta key, for the raw tap's witness.
  readonly deltaHandling: ChatDeltaHandling;
  // The verdict table of the bag the package files for a chat completion, for the fold's witness.
  readonly metadataFields: MetadataTable;
}

function openAiCompatibleProvider(call: ModelCall): ReturnType<typeof createOpenAICompatible> {
  return compatibleProvider(call, authHeaders(call.connection.credential.secret, call.connection.transport?.headers), true);
}

// `includeUsage` asks for the stream's usage frame (`stream_options.include_usage`); a transport whose server sends
// usage on every response leaves it off.
function compatibleProvider(call: ModelCall, headers: Record<string, string>, includeUsage: boolean): ReturnType<typeof createOpenAICompatible> {
  const { connection } = call;
  const args = shapeArgs(call);
  const withExtra = shapedChatBody(call, args);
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
    // Structured tool results ride as parts instead of being JSON-stringified into `content`: a stringified array is
    // not what a multi-part-tolerant endpoint should receive.
    supportsMultiPartToolContent: true,
    transformRequestBody: withExtra,
    // The response schema strips `system_fingerprint` before the drain can see it, so it rides the SDK's own
    // extractor hook, filed under the key the fold reads back (`system-fingerprint.ts`, `providerOptionsKey`).
    metadataExtractor: systemFingerprintExtractor(providerOptionsKey(connection.providerId)),
  });
}

// The window a native row sends as `num_ctx`: the resolved capability's, so the server runs what the fit
// budgets against, never below the floor a settable route holds a preset value to (a guessed window takes the preset's
// number as given for budgeting, but a server window that small only truncates the prompt).
function nativeWindow(call: ModelCall): number | undefined {
  const capability = call.connection.capability;
  return capability.kind === "generation" ? Math.max(capability.generation.context.window, SETTABLE_WINDOW_FLOOR) : undefined;
}

// A row whose folded `features.nativeChat` is `ollama` (D310): the same SDK and the same body shaping, with
// the request translated to `/api/chat` in `shapeBody` (so the capture holds the native body) and the reply
// translated back underneath `wrapFetch`.
function ollamaNativeProvider(call: ModelCall): ReturnType<typeof createOpenAICompatible> {
  const { connection, deps } = call;
  const baseUrl = call.connection.baseUrl;
  const args = shapeArgs(call);
  const withExtra = shapedChatBody(call, args);
  const samplerKeys = samplerBodyKeys(connection.features);
  const userOwned = userOwnedBodyKeys(args);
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
    baseURL: chatBaseOf(call),
    headers: authHeaders(connection.credential.secret, connection.transport?.headers),
    fetch: wrapFetch({
      ...fetchArgs(call, toNative),
      fetch: ollamaNativeFetch(deps.fetch, { baseUrl }),
      translateResponse: (res, readBody) => fromOllamaChat(res, readBody, call.label),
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

// The router transport: the compatible package's body and stream, with the router's attribution headers and its
// response-replay controls on every request. The router's own body fields ride the compatible body shaping, and the
// frames its schema strips are read by `routerFramesMiddleware`. The router documents `include_usage` as
// deprecated with no effect: usage rides every response (https://openrouter.ai/docs/cookbook/administration/usage-accounting).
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

// The chat-completions route built by `@ai-sdk/openai`'s own chat model, for a row whose dialect is `openai`: the
// prompt-cache controls, a service tier and the other fields that model types ride `providerOptions.openai`, which the
// compatible package does not read. The body goes through the same row shaping as every other dialect's (`extras`,
// `includeBody`/`excludeBody`, the output-cap field), applied at the fetch seam because this factory has no
// `transformRequestBody` hook; the capture holds the shaped bytes. `apiKey: ""` keeps the factory off the server
// process's `OPENAI_API_KEY`, and the caller's own headers win the `Authorization` key.
function openAiChatModel(call: ModelCall): LanguageModelV4 {
  const args = shapeArgs(call);
  const shapeBody = shapedChatBody(call, args);
  return createOpenAI({
    baseURL: chatBaseOf(call),
    apiKey: call.connection.credential.secret ?? "",
    headers: authHeaders(call.connection.credential.secret, call.connection.transport?.headers),
    fetch: wrapFetch(fetchArgs(call, shapeBody)),
  }).chat(call.connection.model);
}

/** The `/responses` protocol on this wire, run by `responses.ts`: the same URL convention as the chat transports
 *  (`openAiPath`, so the SDK POSTs `<base>/v1/responses`) and the same wrapped fetch (capture, scrub, response-map). The
 *  SDK's own auth line is built from `apiKey`; an endpoint row has no secret, so the caller's own headers win the
 *  `Authorization` key (the SDK spreads `options.headers` last) and `apiKey: ""` only keeps the factory off the server
 *  process's `OPENAI_API_KEY` fallback.
 *
 *  `reasoningEffort` closes one SDK gap at the body seam: the responses converter gates its whole `reasoning` arm on
 *  its own model catalog (`getOpenAILanguageModelCapabilities`), so for every off-catalog id an options-level
 *  `reasoning` is silently dropped from the body. The shapeBody hook writes the field the SDK should have written, merging
 *  into any `reasoning` arm the body already carries, so a catalog model's own fields survive and the capture sees the
 *  final bytes. `reasoningMode` extends the same seam: the converter writes `mode` only from a providerOptions key that
 *  is itself catalog-gated, so the mode a curated row states is merged into the arm here.
 *
 *  The logprob ask rides the same seam: its `include` member joins the SDK's own list (the encrypted-reasoning one)
 *  rather than replacing it, which a flat `extraBody` key would. */
export function responsesModelFor(
  call: ModelCall,
  reasoningEffort: IntentEffortLevel | undefined,
  reasoningMode: ReasoningExecutionMode | undefined,
  logprobs: number | undefined,
): LanguageModelV4 {
  const foldsRawReasoning = call.connection.features.responsesReasoningStream === "text";
  const args = shapeArgs(call);
  const reasoningPatch = {
    ...(reasoningEffort !== undefined ? { effort: reasoningEffort } : {}),
    ...(reasoningMode !== undefined ? { mode: reasoningMode } : {}),
  };
  // The shape-agnostic row-body rules (`extras`, `includeBody`/`excludeBody`) carry on this route too —
  // everything else in `shapeOutboundBody` is chat-body shaped and would corrupt a Responses body.
  const shapeBody = (body: Record<string, unknown>): Record<string, unknown> => {
    const shaped = withResponsesLogprobs(applyRowExtras({ ...body, ...(call.extraBody ?? {}) }, args), logprobs);
    const current = shaped["reasoning"];
    // A caller's own `reasoning` body wins whole, as it does for every other knob this seam writes.
    if (Object.keys(reasoningPatch).length === 0 || userOwnedBodyKeys(call.connection).has("reasoning") || (current !== undefined && !isPlainObject(current))) {
      return shaped;
    }
    return { ...shaped, reasoning: { ...(current ?? {}), ...reasoningPatch } };
  };
  const rowHeaders = authHeaders(call.connection.credential.secret, call.connection.transport?.headers);
  const fetched = fetchArgs(call, shapeBody);
  return createOpenAI({
    baseURL: chatBaseOf(call),
    apiKey: call.connection.credential.secret ?? "",
    // OpenRouter's response replay covers `/responses` (https://openrouter.ai/docs/guides/features/response-caching); its
    // plan's header set replaces the row's own replay headers, so a lifetime the plan dropped is not sent as typed.
    headers:
      speaksResponseReplay(call.connection) && call.cachePolicy !== undefined
        ? responseCacheHeaders({ configured: rowHeaders, plan: call.cachePolicy })
        : rowHeaders,
    fetch: wrapFetch({
      ...fetched,
      // Every `/responses` route installs the frame guard: the SDK's chunk union has a catch-all that turns every
      // unmapped type into an `unknown_chunk` it ignores. Only the table's content differs per spelling: a `text` row
      // folds the raw-reasoning spelling onto the summary one, and every other row refuses that spelling by name instead
      // of letting the catch-all drop it. The capture keeps the bytes the server sent.
      translateResponse: responsesFrameStream(foldsRawReasoning ? "rewrite" : "guard", fetched.secrets),
    }),
  }).responses(call.connection.model);
}

const COMPATIBLE_TRANSPORT: Transport = {
  language: (call) => openAiCompatibleProvider(call).chatModel(call.connection.model),
  embedding: (call) => openAiCompatibleProvider(call).embeddingModel(call.connection.model),
  image: (call) => openAiCompatibleProvider(call).imageModel(call.connection.model),
  headers: (call) => authHeaders(call.connection.credential.secret, call.connection.transport?.headers),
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
        middleware: routerFramesMiddleware({ route: call.connection.route, secrets: resolvedScrubSet(call.connection), warnings: call.warnings }),
      }),
    embedding: (call) => routerProvider(call, true).embeddingModel(call.connection.model),
    image: (call) => routerProvider(call, false).imageModel(call.connection.model),
    headers: (call) => routerHeadersOf(call, responseReplaySupportedFor(call.connection)),
  },
};

// The chat model each native chat route sends through in place of the dialect's; `null` keeps the dialect's.
const NATIVE_CHAT_TRANSPORTS: Readonly<Record<NativeChatApi, Transport["language"] | null>> = {
  ollama: (call) => ollamaNativeProvider(call).chatModel(call.connection.model),
  none: null,
};

export function languageModelFor(call: ModelCall): LanguageModelV4 {
  const language = NATIVE_CHAT_TRANSPORTS[call.connection.features.nativeChat] ?? TRANSPORTS[call.connection.dialect].language;
  const model = language(call);
  // A server with no native reasoning field and a splittable preset tag pair gets the SDK's stream-time splitter. An
  // empty list keeps the bare model, so every other row pays no wrapper layer.
  const middleware = thinkTagMiddleware({ reasoningKeys: call.connection.features.reasoningKeys, tags: call.reasoningTags });
  return middleware.length === 0 ? model : wrapLanguageModel({ model, middleware });
}

export function embeddingModelFor(call: ModelCall): EmbeddingModelV4 {
  return TRANSPORTS[call.connection.dialect].embedding(call);
}

export function imageModelFor(call: ModelCall): ImageModelV4 {
  return TRANSPORTS[call.connection.dialect].image(call);
}
