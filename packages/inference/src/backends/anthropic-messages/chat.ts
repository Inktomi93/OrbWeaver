// ONE chat turn on the anthropic-messages wire over the SDK's V4 `doStream`. The converter is the
// SDK's: it hoists the leading system block(s), places `cacheControl` per message, forwards a mid-history
// `system` row + its `clearAt` under the betas the curated row enabled, and merges same-role rows
// (a no-op after our floor). Ours: the prompt plan, the cache PLACEMENT (the one placer,
// `backends/wire/cache-control.ts`), the shared reducer and result fold, pre-commit retry. The thinking, effort,
// prefill and structured carriers are the composed plan's (`plan/compose.ts`); this file emits them.
//
// AN ASSISTANT IMAGE IS DROPPED HERE, AND THE REASON IS THE WIRE, NOT THE HOOK. An `image` block on
// an assistant row is `400 "messages.1.content: 'image' blocks are not permitted within assistant turns"`
// (req_011CfEBBYooCmJyWSAv45UPL; the identical body without the block is 200, req_011CfEBBZzjfJ88KQ58U3qzi).
// So a prior reply picture riding back has nowhere to go on this wire and is dropped LOUDLY, by the wire's
// own rule. (Second-order: the converter also GROUPS consecutive same-role rows into one wire message and
// hoists the leading system block out of `messages[]`, so the openai-compat transport's plan-index walk
// would not align here even if the block were legal.)

import type { AnthropicLanguageModelOptions, AnthropicSystemMessageProviderOptions } from "@ai-sdk/anthropic";
import type { JSONObject, LanguageModelV4CallOptions, SharedV4Headers, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { RequestIds } from "@orb/contracts/chat";
import type { GenerationCapability, ResolvedWarning, ResponseCache } from "@orb/contracts/inference";
import { acceptsTurnScopedSystem } from "@orb/contracts/inference";
import type { IntentEffortLevel } from "@orb/contracts/preset";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import type { AnthropicChatRequest, ChatEvent, ChatHistoryMessage, ChatResult, RateLimitSnapshot } from "#contract";
import { generationOf, generationReadOf, ProviderError, replayCensusOf } from "#contract";
import type { AnthropicCall, AnthropicChatDeps } from "#src/contract/anthropic-backend.ts";
import type { ComposedTurn, ComposeRefusal } from "#src/contract/compose.ts";
import type { ProviderLogger } from "#src/contract/http.ts";
import type { StructuredPlan } from "#src/contract/structured.ts";
import type { DrainCallbacks, StreamDrain, WirePlan } from "#src/contract/v4.ts";
import type { CacheWriteReceipt, ExplicitCachePlan } from "#src/contract/wire.ts";
import { isJsonObject } from "#src/contract/wire.ts";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { resolveCachePolicy } from "#src/plan/cache.ts";
import { composeRefusalError, composeTurn } from "#src/plan/compose.ts";
import { ANTHROPIC_OFF_THINKING } from "#src/plan/reasoning.ts";
import { structuredChatResult } from "#src/plan/reply.ts";
import type { SpelledSampling } from "#src/plan/sampling.ts";
import { spellSampling } from "#src/plan/sampling.ts";
import { providerErrorFromHttp, withSchemaRejection } from "../http/error-classify.ts";
import { observeChatResult } from "../http/generation-observation.ts";
import { turnAbortSignal } from "../http/idle-timeout.ts";
import { createLiveEvents } from "../http/live-events.ts";
import { providerLogger } from "../http/provider-log.ts";
import { rateLimitCanaryEvent, rateLimitFromHeaders } from "../http/rate-limit-headers.ts";
import { requestIdsFromHeaders } from "../http/request-ids.ts";
import { cachePolicyContextOf, responseCacheOf, responseReplaySupportedFor } from "../http/response-cache.ts";
import { runWithPreCommitRetry } from "../http/retry.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { emitTurnSpanEvents } from "../http/turn-span.ts";
import { plannedOptions, standardSampling } from "../v4/options.ts";
import { buildWirePlan, replayedPlan, withMessageOptions } from "../v4/prompt.ts";
import { cutCallWarnings, emitTurnReceipts, reportedCostOf, sdkWarnings, toChatResult } from "../v4/result.ts";
import { drainStream } from "../v4/stream.ts";
import { effortWordOf } from "../wire/applied-effort.ts";
import { automaticCachePlan, explicitCachePlan, placeExplicitCacheMarkers } from "../wire/cache-control.ts";
import { CHAT_REQUEST_WITNESS, requestFieldWarnings } from "../wire/chat-request-witness.ts";
import { contextCompressionBody } from "../wire/context-compression.ts";
import { ownServerRefusals } from "../wire/own-server-refusals.ts";
import { prefixBindingDropsOf } from "../wire/provider-metadata.ts";
import type { WitnessBook } from "../wire/unmodelled-witness.ts";
import { foldWitnesses, hasAnswer, refuseWitnessedCut, witnessBook } from "../wire/unmodelled-witness.ts";
import { upstreamRoutingBody } from "../wire/upstream-routing.ts";
import { foldUnnamedFields, VENDOR_METADATA_WITNESS, witnessUnnamedFields } from "../wire/vendor-metadata-witness.ts";
import { anthropicEventStream } from "./events.ts";
import { anthropicExtras } from "./extras.ts";
import { billedAsOf, iterationUsageOf } from "./iterations.ts";
import { anthropicModelFor } from "./model.ts";
import { refusalEventOf } from "./refusal.ts";

/** `wireMeta` → the per-row anthropic provider options: on a mid-history system row the `clearAt` (only when
 *  the curated row says the model honours it). */
function rowOptionsFor(generation: GenerationCapability, warnings: ResolvedWarning[]): (row: ChatHistoryMessage) => SharedV4ProviderOptions | undefined {
  return (row) => {
    const meta = row.wireMeta;
    if (meta === undefined) {
      return;
    }
    if (row.role !== "system" || meta.clearAt === undefined) {
      return;
    }
    if (!acceptsTurnScopedSystem(generation)) {
      warnings.push({ code: "dynamic_context_demoted", message: "clearAt ignored: the curated row does not advertise the clear-at beta for this model" });
      return;
    }
    return { [PROVIDER_OPTIONS_KEY.anthropic]: { clearAt: meta.clearAt } satisfies AnthropicSystemMessageProviderOptions };
  };
}

function placeCache(args: {
  readonly plan: WirePlan;
  readonly req: AnthropicChatRequest;
  readonly cachePlan: ExplicitCachePlan | null;
  readonly generation: GenerationCapability;
  readonly log: ProviderLogger;
  readonly toolBlocks: number;
  readonly automaticCache: ExplicitCachePlan | null;
}): { readonly patches: ReadonlyMap<number, JSONObject>; readonly written: CacheWriteReceipt } {
  const { plan, req, cachePlan, generation, log, toolBlocks } = args;
  const placed = placeExplicitCacheMarkers({ plan: cachePlan, rows: plan.rows, staticSystem: req.systemPrompt.static.trim(), generation, log });
  return {
    patches: placed.patches,
    written: { historyDepths: placed.historyDepths, systemBlocks: placed.systemBlocks, toolBlocks, requestBlocks: args.automaticCache === null ? 0 : 1 },
  };
}

/** The thinking types that run no thinking before the reply; a turn that sent one ran with reasoning off. */
const OFF_THINKING_TYPES: readonly unknown[] = Object.values(ANTHROPIC_OFF_THINKING).map((thinking) => thinking.type);

/** The operator alarm for thinking the API dropped under `drop_block` (the plan's block binding on a prefix-bound
 *  model, so a missed edit costs that block and never the turn). The carried history is built append-only,
 *  so every drop names a prefix edit to find; the per-turn count rides the record's provider sidecar
 *  (`thinkingDropped`). Paths only, never content. */
function raiseThinkingDrops(log: ProviderLogger, drain: StreamDrain, turnId: string, model: string): void {
  const paths = prefixBindingDropsOf(drain.providerMetadata?.[PROVIDER_OPTIONS_KEY.anthropic]) ?? [];
  if (paths.length > 0) {
    log.emit("error", "provider.thinking_dropped", { turnId, model, dropped: paths.length, paths });
  }
}

/** THE TOOL-LIST CACHE BREAKPOINT. The tool list is a large, stable prefix that changes far less
 *  often than the history does, and Anthropic caches everything up to a breakpoint — so one `cacheControl` on
 *  the LAST tool caches the whole list. Placed only when the model's capability says explicit prompt caching
 *  is worth the write AND the connection has caching on; `undefined` leaves every tool's provider options
 *  absent. Tools come FIRST in Anthropic's prefix order, so this marker carries the turn's one directive: a
 *  5m tool marker ahead of a 1h system or history marker is exactly the order the API forbids. */
function toolCacheOptions(generation: GenerationCapability, cachePlan: ExplicitCachePlan | null, hasTools: boolean): SharedV4ProviderOptions | undefined {
  return hasTools && cachePlan !== null && generation.turns?.explicitPromptCache === true
    ? { [PROVIDER_OPTIONS_KEY.anthropic]: { cacheControl: { ...cachePlan.directive } } satisfies AnthropicLanguageModelOptions }
    : undefined;
}

/** How the SDK carries a planned payload: `outputFormat` (`output_config.format`) for a native format, so the SDK
 *  never picks a vehicle itself, and one call with parallel use off for a tool vehicle. */
function anthropicStructuredOptions(plan: StructuredPlan): Pick<AnthropicLanguageModelOptions, "structuredOutputMode" | "disableParallelToolUse"> {
  const vehicle = plan.responseFormat?.vehicle;
  if (vehicle === undefined) {
    return {};
  }
  return vehicle === "response-format" ? { structuredOutputMode: "outputFormat" } : { disableParallelToolUse: true };
}

/** The planned schema when the payload rides `output_config.format`; a tool vehicle's schema is the tool's own. */
function nativeSchemaOf(plan: StructuredPlan | undefined): Record<string, unknown> | undefined {
  return plan?.responseFormat?.vehicle === "response-format" ? plan.responseFormat.schema : undefined;
}

function anthropicOptions(
  req: AnthropicChatRequest,
  turn: ComposedTurn<"anthropic-messages">,
  warnings: ResolvedWarning[],
  model: {
    readonly toolCache: SharedV4ProviderOptions | undefined;
    readonly automaticCache: ExplicitCachePlan | null;
    readonly sampling: SpelledSampling["options"];
  },
): Omit<LanguageModelV4CallOptions, "prompt" | "abortSignal"> {
  const { toolCache } = model;
  const { knobs, structured: plan } = turn;
  const { thinking, effort } = turn.reasoning.spelling;
  if (knobs.verbosity !== undefined) {
    warnings.push({ code: "verbosity_dropped", message: "verbosity ignored: the anthropic wire has no verbosity field" });
  }
  const modelled = {
    ...(model.automaticCache === null ? {} : ({ cacheControl: { ...model.automaticCache.directive } } satisfies Partial<AnthropicLanguageModelOptions>)),
    // `sendReasoning` is deliberately NOT spelled: the SDK defaults it to true (`@ai-sdk/anthropic@4.0.115`'s
    // request builder, `anthropicOptions?.sendReasoning ?? true`), and the replayed-thinking cases in
    // `tests/inference/backends/anthropic-messages/chat-wire.int.test.ts` go red if that default ever flips.
    thinking,
    ...(effort !== undefined ? ({ effort } satisfies Partial<AnthropicLanguageModelOptions>) : {}),
    ...(turn.tools.parallelOff ? ({ disableParallelToolUse: true } satisfies Partial<AnthropicLanguageModelOptions>) : {}),
    ...anthropicStructuredOptions(plan),
  } satisfies AnthropicLanguageModelOptions;
  const anthropic: JSONObject = {
    // The SDK-modelled `extras` slice; the rest of the user's body merges over the built body (`anthropicModelFor`).
    ...anthropicExtras(req.connection, warnings),
    ...modelled,
  };
  return {
    ...standardSampling(model.sampling, knobs.maxOutputTokens),
    ...plannedOptions(plan, { cacheLastTool: toolCache }),
    providerOptions: { [PROVIDER_OPTIONS_KEY.anthropic]: anthropic },
  };
}

/** The effort THIS request carried, read off the OPTIONS the builder produced (never recomputed from the
 *  knobs): thinking spelled OFF (either off spelling) ⇒ `none`; a spelled SDK effort ⇒ that word; neither (a
 *  `minimal` the SDK vocabulary dropped, an adaptive turn with no dial) ⇒ `null` — the model reasoned at its own
 *  default, which is unrecorded. */
function appliedEffortOf(options: Pick<LanguageModelV4CallOptions, "providerOptions">): IntentEffortLevel | null {
  const anthropic = options.providerOptions?.[PROVIDER_OPTIONS_KEY.anthropic];
  const thinking = anthropic?.["thinking"];
  if (isJsonObject(thinking) && OFF_THINKING_TYPES.includes(thinking["type"])) {
    return "none";
  }
  return effortWordOf(anthropic?.["effort"]);
}

interface StreamOnceArgs {
  readonly scheduleTimeout: ScheduleOp;
  readonly call: AnthropicCall;
  readonly options: LanguageModelV4CallOptions;
  readonly req: AnthropicChatRequest;
  readonly now: Clock;
  readonly markCommitted: () => void;
  readonly onFirstDelta: (at: number) => void;
  /** The response headers the V4 stream result exposes — before the first part, once per attempt. */
  readonly onResponse: (headers: SharedV4Headers | undefined) => void;
}

/** What one attempt produced: the drained stream, the unmodelled events its reply screen withheld, and the reasoning
 *  metadata fields the SDK filed that no verdict names. */
interface Attempt {
  readonly drain: StreamDrain;
  readonly report: ReturnType<WitnessBook["report"]>;
  readonly fields: ReturnType<WitnessBook["report"]>;
}

/** The drain callback that witnesses each reasoning part's Messages metadata field the reasoning table names no verdict
 *  for into `book`. */
export function reasoningFieldsWitness(book: WitnessBook): NonNullable<DrainCallbacks["onReasoningMetadata"]> {
  return (metadata) => {
    witnessUnnamedFields(book, VENDOR_METADATA_WITNESS.anthropicReasoning, metadata?.[PROVIDER_OPTIONS_KEY.anthropic]);
  };
}

// One attempt: the stream drained through the reply screen, each attempt with its own witness books.
async function streamOnce(args: StreamOnceArgs): Promise<Attempt> {
  const { call, req, markCommitted } = args;
  const onDelta = req.onDelta;
  const idle = turnAbortSignal(req.signal, req.connection.features.requestTimeoutMs, args.scheduleTimeout);
  let first = true;
  const commit = (): void => {
    if (first) {
      first = false;
      args.onFirstDelta(args.now());
    }
    markCommitted();
  };
  // A pre-commit retry redials, so each attempt screens into its own book.
  const book = witnessBook();
  const lost = witnessBook();
  const fields = witnessBook();
  try {
    const { stream, response } = await anthropicModelFor({ ...call, translateResponse: anthropicEventStream(book, lost) }).doStream({
      ...args.options,
      abortSignal: idle.signal,
    });
    args.onResponse(response?.headers);
    const drain = await drainStream(stream, {
      label: call.label,
      onPart: idle.reset,
      onText: (text): void => {
        commit();
        onDelta?.({ kind: "text", text });
      },
      onReasoning: (text): void => {
        commit();
        onDelta?.({ kind: "reasoning", text });
      },
      onReasoningMetadata: reasoningFieldsWitness(fields),
    });
    return { drain, report: book.report(), fields: fields.report() };
  } catch (error) {
    throw refuseWitnessedCut(error, lost, { label: call.label, route: req.connection.route });
  } finally {
    idle.dispose();
  }
}

/** One Messages turn as compose plans it, beside the prompt layout its ask read and the warnings that layout raised. */
interface AnthropicTurnPlan {
  readonly plan: WirePlan;
  readonly rowWarnings: readonly ResolvedWarning[];
  readonly composed: ComposedTurn<"anthropic-messages"> | ComposeRefusal;
}

/** Compose a Messages turn without sending it. The runner sends this plan, and the route selector composes the same
 *  plan to decide whether this route carries the turn, so both read one ask. */
export function planAnthropicTurn(req: AnthropicChatRequest): AnthropicTurnPlan {
  const { connection } = req;
  const generation = generationOf(connection, `${connection.providerId} chat (${connection.model})`);
  const rowWarnings: ResolvedWarning[] = [];
  const plan = buildWirePlan({
    systemPrompt: req.systemPrompt,
    history: req.history,
    rowOptions: rowOptionsFor(generation, rowWarnings),
    splitSystem: true,
  });
  const composed = composeTurn("anthropic-messages", connection, generation, {
    routeOffer: req.routeOffer,
    params: req.params,
    posture: req.posture,
    terminalToolsAttached: req.terminalToolsAttached,
    formats: req.responseFormat === undefined ? undefined : [req.responseFormat],
    withheld: req.withheld,
    tools: req.tools,
    toolChoice: req.toolChoice,
    endsOnAssistant: plan.endsOnAssistant,
    replayItems: replayCensusOf(req.history),
    prefillReasoning: req.prefillReasoning,
    cache: resolveCachePolicy({
      context: cachePolicyContextOf(connection, responseReplaySupportedFor(connection)),
      generation: generationReadOf(connection),
      preset: req.params.responseCache,
      request: req.responseCache,
      requestedDepth: req.cacheBreakpointDepth,
    }),
  });
  return { plan: replayedPlan(plan, composed), rowWarnings, composed };
}

export async function runAnthropicChatTurn(req: AnthropicChatRequest, deps: AnthropicChatDeps): Promise<ChatResult> {
  const { connection } = req;
  const label = `${connection.providerId} chat (${connection.model})`;
  const generation = generationOf(connection, label);
  // The prefill refusal and the carriers a trailing assistant row rules out are the composed plan's: a caller that
  // bypasses the assembly's prefill reshaping is refused before the upstream 400.
  const planned = planAnthropicTurn(req);
  if (!planned.composed.ok) {
    throw composeRefusalError(planned.composed, connection, label);
  }
  const { plan, rowWarnings } = planned;
  const composed = planned.composed;
  const { knobs, structured } = composed;
  const warnings: ResolvedWarning[] = [
    ...composed.warnings,
    ...ownServerRefusals(connection),
    ...requestFieldWarnings(req, CHAT_REQUEST_WITNESS["anthropic-messages"]["anthropic-messages"]),
    ...rowWarnings,
  ];
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const startedAt = deps.now();
  let firstDeltaAt: number | undefined;
  // A box, not a `let`: the value is assigned inside the stream callback, and TypeScript narrows a `let` read
  // after an `await` to its initializer (a property read is re-widened across the call).
  const response: { rateLimit: RateLimitSnapshot | null; requestIds: RequestIds | null; responseCache: ResponseCache | undefined } = {
    rateLimit: null,
    requestIds: null,
    responseCache: undefined,
  };
  const secrets = resolvedScrubSet(connection);
  const cachePlan = explicitCachePlan(composed.cache);
  const automaticCache = automaticCachePlan(composed.cache);
  if (plan.assistantMedia.size > 0) {
    warnings.push({
      code: "image_edit_dropped",
      message: "a prior reply picture was not re-sent: the Anthropic Messages wire does not permit image blocks inside an assistant turn",
    });
  }
  // The tool list is its own cacheable prefix. Decided BEFORE `placeCache` so the receipt can count the
  // breakpoint the option builder is about to place (Anthropic's per-request breakpoint budget is small).
  const toolCache = toolCacheOptions(generation, cachePlan, req.tools !== undefined && req.tools.length > 0);
  const cache = placeCache({ plan, req, cachePlan, generation, log, toolBlocks: toolCache === undefined ? 0 : 1, automaticCache });
  const prompt = withMessageOptions(plan.prompt, PROVIDER_OPTIONS_KEY.anthropic, cache.patches);
  const spelled = spellSampling(composed.sampling, { sampling: composed.knobs.sampling, thinking: composed.reasoning.resolved.enabled }, warnings);
  const options = anthropicOptions(req, composed, warnings, { toolCache, automaticCache, sampling: spelled.options });
  const call: AnthropicCall = {
    connection,
    deps: deps.transport,
    label,
    api: req.api,
    chatId: req.chatId,
    buddyStep: req.buddyStep,
    turnId: knobs.turnId,
    plannedSchema: nativeSchemaOf(structured),
    cachePolicy: composed.cache,
    samplerBody: { ...spelled.body, ...upstreamRoutingBody(connection, req.chatId), ...contextCompressionBody(connection, knobs) },
    warnings,
  };
  const classify = (err: unknown): ProviderError =>
    err instanceof ProviderError
      ? err
      : withSchemaRejection(providerErrorFromHttp(err, label, { secrets, wire: connection.wire, now: deps.now }), err, {
          log,
          model: connection.model,
          mode: structured.mode,
          secrets,
        });
  // THE TYPED-FAILURE BOUNDARY. `runWithPreCommitRetry` re-throws the ORIGINAL error on purpose (its JSDoc
  // states it: the classification is only the retry policy's input, and the openai-compat replay below peels
  // `responseBody`/`cause` off that raw object, which `providerErrorFromHttp` would have scrubbed away). But
  // every streaming-chat failure then escapes the package RAW, breaking the one thing `contract/errors.ts`
  // promises: "ONE error class across every task so a consumer catches a single type regardless of which
  // backend threw". A cancelled turn surfaces a bare `DOMException: AbortError` here while the agent-sdk and
  // local-light wires surface `ProviderError{kind:"aborted"}`, and `entry/compose/chat.ts` hands the rejection
  // straight on without normalising. So the classify happens HERE, outside everything that needs the raw
  // error and inside nothing that does. `classify` returns an existing `ProviderError` untouched.
  const live = createLiveEvents(req.onEvent, deps.now);
  const { drain, report, fields } = await runWithPreCommitRetry(
    (markCommitted) =>
      streamOnce({
        scheduleTimeout: deps.scheduleTimeout,
        call,
        options: { ...options, prompt },
        req,
        now: deps.now,
        markCommitted,
        onFirstDelta: (at) => {
          firstDeltaAt = at;
        },
        onResponse: (headers) => {
          response.rateLimit = rateLimitFromHeaders(headers, deps.now());
          response.requestIds = requestIdsFromHeaders(headers);
          response.responseCache = composed.cache.replay.supported ? responseCacheOf(headers, secrets) : undefined;
          live.onResponse();
        },
      }),
    classify,
    {
      signal: req.signal,
      now: deps.now,
      scheduleTimeout: deps.scheduleTimeout,
      random: deps.random,
      onRetry: live.onRetry,
      ...(deps.addSpanEvent !== undefined ? { addSpanEvent: deps.addSpanEvent } : {}),
    },
  ).catch((err: unknown): never => {
    throw classify(err);
  });
  // The SDK's OWN drops land in the SAME array as the funnel's, BEFORE the result is folded — so one
  // push reaches the turn's `warning` events, the capability receipt and the sampling receipt alike.
  warnings.push(...sdkWarnings(drain.warnings), ...cutCallWarnings(drain, composed.chosen, label));
  const finishedAt = deps.now();
  const refusal = refusalEventOf(drain, connection.model, finishedAt);
  const { route } = connection;
  const billedAs = billedAsOf(drain.usage?.raw);
  const iterated = iterationUsageOf(drain, connection, (model) => deps.routePricing({ model, route }), {
    at: finishedAt,
    cacheWriteTtl: composed.cache.prefix.ttl,
    billedAs,
  });
  // A stream event the SDK cannot model went by with a warning; the turn is refused only when it ended with no content.
  foldWitnesses({
    report,
    answered: refusal !== null || hasAnswer(drain),
    label,
    route: req.connection.route,
    warnings,
    log,
    logged: deps.loggedWitnesses,
  });
  foldUnnamedFields(fields, { label, route: req.connection.route, warnings, log, logged: deps.loggedWitnesses });
  const folded = toChatResult(drain, {
    model: connection.model,
    providerId: connection.providerId,
    wire: connection.wire,
    route: connection.route,
    connectionId: connection.connectionId,
    providerMetadataKey: PROVIDER_OPTIONS_KEY.anthropic,
    generation,
    maxOutputTokens: knobs.maxOutputTokens,
    startedAt,
    firstDeltaAt,
    now: finishedAt,
    measuredCost: reportedCostOf(drain.usage?.raw),
    pricing: connection.features.pricing,
    cacheWriteTtl: composed.cache.prefix.ttl,
    billedAs,
    // The `msg_…` response id — the support handle; OpenRouter's is the `gen-…` on its own transport.
    generationId: drain.responseId ?? null,
    appliedEffort: appliedEffortOf(options),
    rateLimit: response.rateLimit,
    requestIds: response.requestIds,
    responseCache: response.responseCache,
    warnings,
    ...(iterated === null
      ? {}
      : {
          tokenUsage: { ...iterated.tokenUsage, reasoningTokens: drain.usage?.outputTokens.reasoning ?? null },
          estimatedCost: iterated.cost,
        }),
  });
  // The direct wire's two extra signals beside the warnings: a classifier block as the existing
  // `refusal` member, and the rate-limit canary from `allowed_warning` up.
  const extraEvents: ChatEvent[] = [refusal, rateLimitCanaryEvent(response.rateLimit, finishedAt)].filter((event): event is ChatEvent => event !== null);
  await observeChatResult(req, folded);
  const turn: ChatResult = structuredChatResult(extraEvents.length > 0 ? { ...folded, events: [...folded.events, ...extraEvents] } : folded, structured);
  if (response.rateLimit !== null) {
    log.emit(response.rateLimit.status === "allowed" ? "debug" : "warn", "provider.rate_limit", { turnId: knobs.turnId, ...response.rateLimit });
  }
  // One number, both surfaces: the log receipt and the span events must report the same placement fact.
  const breakpointsPlaced = cache.written.systemBlocks + cache.written.historyDepths.length + cache.written.toolBlocks + cache.written.requestBlocks;
  emitTurnReceipts({
    log,
    knobs,
    generation,
    api: req.api,
    providerId: req.connection.providerId,
    requestedModel: req.connection.model,
    requestedParams: { ...req.params },
    usage: turn.usage,
    warnings,
    cache: {
      breakpointsPlaced,
      breakpointOffsets: cache.written.historyDepths,
    },
  });
  raiseThinkingDrops(log, drain, knobs.turnId, connection.model);
  // The turn's own timeline. The receipts above are the LOG surface; these three are the TRACE surface,
  // and they answer the questions a span's duration alone cannot (first-delta split, stop reason, cache hit).
  emitTurnSpanEvents({
    addSpanEvent: deps.addSpanEvent,
    turnId: knobs.turnId,
    model: connection.model,
    startedAt,
    firstDeltaAt,
    turn,
    cache: {
      breakpointsPlaced,
      readTokens: turn.usage.cacheReadTokens,
      writeTokens: turn.usage.cacheWriteTokens,
    },
  });
  return live.settle(turn);
}
