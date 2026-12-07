// ONE chat turn on the openai-compat wire over a V4 `doStream`. The turn: the shared prompt builder lays out the wire
// plan, the composed plan (`plan/compose.ts`) decides the knobs, reasoning, prefill stamp and structured carriers
// ONCE, the placer decides the cache breakpoints (a route whose plan places markers), the dialect's option builder
// emits what the SDK models natively, the transport's hooks shape the rest of the body, the shared reducer drains the stream, and the
// result mapper folds usage/cost/finish onto the one `ChatResult` record. Pre-commit retry + the
// openrouter mandatory-reasoning strip-and-replay-once ride `runWithPreCommitRetry`; every degrade is a
// `warning` event (D41).

import type { OpenAILanguageModelChatOptions } from "@ai-sdk/openai";
import type { OpenAICompatibleLanguageModelChatOptions } from "@ai-sdk/openai-compatible";
import type { JSONObject, LanguageModelV4CallOptions, SharedV4Headers, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { RequestIds } from "@orb/contracts/chat";
import type { CachePolicy, GenerationCapability, ResolvedWarning, ResponseCache } from "@orb/contracts/inference";
import { cacheMinTokensOf, DEFAULT_ATTACHMENT_QUALITY } from "@orb/contracts/inference";
import type { IntentEffortLevel } from "@orb/contracts/preset";
import { isPlainObject } from "@orb/kit/guards";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import type { ChatResult, OpenAiCompatChatRequest, RateLimitSnapshot, ResolvedChatKnobs } from "#contract";
import { generationOf, generationReadOf, ProviderError, replayCensusOf } from "#contract";
import type { ChatCompletionsReasoningSpelling, ComposedTurn, ComposeRefusal } from "#src/contract/compose.ts";
import { EFFORT_OFF } from "#src/contract/compose.ts";
import type { ProviderLogger } from "#src/contract/http.ts";
import type { ModelCall, OpenAiCompatChatDeps } from "#src/contract/openai-backend.ts";
import type { StructuredPlan } from "#src/contract/structured.ts";
import type { StreamDrain, WirePlan } from "#src/contract/v4.ts";
import type { CacheWriteReceipt, ExplicitCachePlan } from "#src/contract/wire.ts";
import { CHAT_BODY_KEY, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { resolveCachePolicy } from "#src/plan/cache.ts";
import { composeRefusalError, composeTurn, plannedChatBody } from "#src/plan/compose.ts";
import { structuredChatResult } from "#src/plan/reply.ts";
import type { SpelledSampling } from "#src/plan/sampling.ts";
import { samplerKnobOfKey, spellSampling } from "#src/plan/sampling.ts";
import { forbiddenAsRefusal, providerErrorFromHttp, refusalWords, withSchemaRejection } from "../http/error-classify.ts";
import { observeChatResult } from "../http/generation-observation.ts";
import { turnAbortSignal } from "../http/idle-timeout.ts";
import { createLiveEvents } from "../http/live-events.ts";
import { providerLogger } from "../http/provider-log.ts";
import { rateLimitCanaryEvent, rateLimitFromHeaders } from "../http/rate-limit-headers.ts";
import { requestIdsFromHeaders } from "../http/request-ids.ts";
import type { ChatPromptCacheFields } from "../http/response-cache.ts";
import { cachePolicyContextOf, implicitPromptCacheFields, responseCacheOf, responseReplaySupportedFor, speaksResponseReplay } from "../http/response-cache.ts";
import { runWithPreCommitRetry } from "../http/retry.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { emitTurnSpanEvents } from "../http/turn-span.ts";
import { plannedOptions, standardSampling } from "../v4/options.ts";
import { buildWirePlan, replayedPlan } from "../v4/prompt.ts";
import { cutCallWarnings, emitTurnReceipts, reportedCostOf, sdkWarnings, toChatResult } from "../v4/result.ts";
import { drainStream } from "../v4/stream.ts";
import { effortWordOf } from "../wire/applied-effort.ts";
import { automaticCachePlan, explicitCachePlan, placeExplicitCacheMarkers } from "../wire/cache-control.ts";
import { CHAT_REQUEST_WITNESS, requestFieldWarnings } from "../wire/chat-request-witness.ts";
import type { LogprobTap } from "../wire/logprobs.ts";
import { chatLogprobsBody, logprobTap } from "../wire/logprobs.ts";
import { ownServerRefusals } from "../wire/own-server-refusals.ts";
import { upstreamRoutingBody } from "../wire/upstream-routing.ts";
import { ownedBodyKeysOf } from "./body.ts";
import { languageModelFor, sdkKeyOf, transportFactsOf } from "./model.ts";
import type { RawTap } from "./raw-tap.ts";
import { chatCompletionsTap, foldTap } from "./raw-tap.ts";
import { isMandatoryReasoningRejection } from "./reasoning.ts";
import { spelledReplyRefusal, spelledServerRefusal } from "./server-refusals.ts";
import { servicePricedStandard } from "./service-tier.ts";
import { resolveBannedPhrases, resolveWordBias } from "./tokens.ts";

const CONTEXT_COMPRESSION_PLUGIN = "context-compression";
const MIDDLE_OUT_ENGINE = "middle-out";
const OLLAMA_THINK_KEY = "think";
const SESSION_ID_HEADER = "x-session-id";

// ── cache placement (explicit-cache routes) ────────────────────────────────────────────────────────────────────

interface CachePlacement {
  readonly patches: ReadonlyMap<number, JSONObject>;
  readonly written: CacheWriteReceipt;
}

/** Place only markers admitted by the resolved route and connection settings. */
function placeCache(args: {
  readonly plan: WirePlan;
  readonly req: OpenAiCompatChatRequest;
  readonly cachePlan: ExplicitCachePlan | null;
  readonly generation: GenerationCapability;
  readonly log: ProviderLogger;
  readonly automaticCache: ExplicitCachePlan | null;
}): CachePlacement {
  const { plan, req, generation, log } = args;
  const placed = placeExplicitCacheMarkers({
    plan: args.cachePlan,
    systemMinTokens: generation.turns?.marksUnderCacheMinimum === true ? 0 : cacheMinTokensOf(generation),
    rows: plan.rows,
    staticSystem: req.systemPrompt.static.trim(),
    generation,
    log,
  });
  return {
    patches: placed.patches,
    // The explicit-cache routes mark no tool.
    written: { historyDepths: placed.historyDepths, systemBlocks: placed.systemBlocks, toolBlocks: 0, requestBlocks: args.automaticCache === null ? 0 : 1 },
  };
}

// ── the per-dialect option builders ───────────────────────────────────────────────────────────────────────

type OpenRouterSpelling = Extract<ChatCompletionsReasoningSpelling, { readonly channel: "openrouter-block" }>;
type CompatibleSpelling = Extract<ChatCompletionsReasoningSpelling, { readonly channel: "effort-word" }>;

/** The turn's composed knobs and spellings, computed once per turn (never per attempt). */
interface TurnKnobs<S extends ChatCompletionsReasoningSpelling = ChatCompletionsReasoningSpelling> {
  readonly automaticCache: ExplicitCachePlan | null;
  /** The upstream the cache plan keeps the turn on (`turns.cacheUpstream`), on a route that takes one. */
  readonly upstreamPin: CachePolicy["prefix"]["upstreamPin"];
  readonly knobs: ResolvedChatKnobs;
  /** The samplers as the planned spelling writes them: the V4 options and the row's own body fields. */
  readonly sampling: SpelledSampling;
  /** The composed reasoning spelling (`plan/reasoning.ts`): OpenRouter's block, or the compatible word and switches. */
  readonly reasoning: S;
  /** The turn's tools, tool choice and structured payload as composed. */
  readonly plan: StructuredPlan;
  /** `parallel_tool_calls: false` rides: the tools planner chose it (`plan/tools.ts`). */
  readonly parallelOff: boolean;
}

/** The planned response format's strictness, where one rides natively. */
function plannedStrict(plan: StructuredPlan): boolean | undefined {
  return plan.responseFormat?.vehicle === "response-format" ? plan.responseFormat.strict : undefined;
}

interface TurnShape {
  readonly options: Omit<LanguageModelV4CallOptions, "prompt" | "abortSignal">;
  readonly extraBody: Record<string, unknown>;
  readonly templateOff?: boolean | undefined;
}

/** The openai-compatible transport: the planned effort word and budget field; verbosity rides the SDK's
 *  `textVerbosity` option; the unmodelled sampler knobs ride `providerOptions[name]` under the row's own spelling,
 *  which the SDK spreads into the body. */
function openAiCompatibleShape(turn: TurnKnobs<CompatibleSpelling>, key: string): TurnShape {
  const { knobs, sampling } = turn;
  const { word: effort, budgetBody: budget, templateOff } = turn.reasoning;
  const strict = plannedStrict(turn.plan);
  const providerOptions: SharedV4ProviderOptions = {
    [key]: {
      // The row's own sampler and budget spellings ride beside the typed options; the SDK spreads them into the body.
      ...sampling.body,
      ...budget,
      ...({
        ...(knobs.verbosity !== undefined ? ({ textVerbosity: knobs.verbosity } satisfies Partial<OpenAICompatibleLanguageModelChatOptions>) : {}),
        ...(strict !== undefined ? ({ strictJsonSchema: strict } satisfies Partial<OpenAICompatibleLanguageModelChatOptions>) : {}),
      } satisfies OpenAICompatibleLanguageModelChatOptions),
    },
  };
  return {
    options: {
      ...standardSampling(sampling.options, knobs.maxOutputTokens),
      ...(effort !== undefined ? { reasoning: effort } : {}),
      ...plannedOptions(turn.plan),
      providerOptions,
    },
    extraBody: parallelToolCallsBody(turn),
    templateOff,
  };
}

/** The cache-control body keys the plan resolved, written over the shape's own body for the dialects whose SDK has no
 *  typed option for them. */
function withPrefixBody<S extends TurnShape>(shape: S, body: Record<string, unknown>): S {
  return { ...shape, extraBody: { ...shape.extraBody, ...body } };
}

/** The `@ai-sdk/openai` chat route: the options that model types ride `providerOptions.openai`. The prompt-cache controls
 *  are the typed fields the plan resolved (`implicit`), where the compatible shape writes them as raw body keys; the
 *  unmodelled sampler spellings the compatible package spreads into the body have no option here, so they ride the raw
 *  body. `systemMessageMode: "system"` keeps the system row's role the compatible body sends: the SDK would otherwise
 *  send `developer` to the models its catalog calls reasoning models, and an id the catalog does not know resolves to
 *  nothing, which throws. */
function openAiNativeShape(turn: TurnKnobs<CompatibleSpelling>, implicit: ChatPromptCacheFields): TurnShape {
  const { knobs, sampling } = turn;
  const { word: effort, budgetBody: budget, templateOff } = turn.reasoning;
  const strict = plannedStrict(turn.plan);
  const providerOptions: SharedV4ProviderOptions = {
    [PROVIDER_OPTIONS_KEY.openai]: {
      systemMessageMode: "system",
      ...(knobs.verbosity !== undefined ? ({ textVerbosity: knobs.verbosity } satisfies Partial<OpenAILanguageModelChatOptions>) : {}),
      ...(strict !== undefined ? ({ strictJsonSchema: strict } satisfies Partial<OpenAILanguageModelChatOptions>) : {}),
      ...(implicit.key === null ? {} : ({ promptCacheKey: implicit.key } satisfies Partial<OpenAILanguageModelChatOptions>)),
      ...(implicit.breakpoint === null ? {} : ({ promptCacheOptions: implicit.breakpoint } satisfies Partial<OpenAILanguageModelChatOptions>)),
      ...(implicit.retention === null ? {} : ({ promptCacheRetention: implicit.retention } satisfies Partial<OpenAILanguageModelChatOptions>)),
    } satisfies OpenAILanguageModelChatOptions,
  };
  return {
    options: {
      ...standardSampling(sampling.options, knobs.maxOutputTokens),
      ...(effort !== undefined ? { reasoning: effort } : {}),
      ...plannedOptions(turn.plan),
      providerOptions,
    },
    extraBody: { ...sampling.body, ...budget, ...parallelToolCallsBody(turn) },
    templateOff,
  };
}

// The @ai-sdk/openai-compatible provider models no `parallel_tool_calls`, so the switch rides the raw body.
function parallelToolCallsBody(turn: TurnKnobs): Record<string, unknown> {
  return turn.parallelOff ? { parallel_tool_calls: false } : {};
}

const PLUGINS_KEY = "plugins";
const SESSION_ID_KEY = "session_id";
const PROMPT_CACHE_KEY = "prompt_cache_key";

/** The router's session id: the chat's, unless the user's own body or headers name a session or a cache key. */
function routerSession(req: OpenAiCompatChatRequest, owned: ReadonlySet<string>): Record<string, unknown> {
  const headerSession = new Headers(req.connection.transport?.headers).get(SESSION_ID_HEADER);
  if (req.chatId === undefined || headerSession !== null || owned.has(SESSION_ID_KEY) || owned.has(PROMPT_CACHE_KEY)) {
    return {};
  }
  return { [SESSION_ID_KEY]: req.chatId };
}

/** The router transport: the compatible package with the router's reasoning block, the managed context-compression
 *  plugin, its session id and the upstream pin the cache needs, as body fields. Verbosity rides the body too: the
 *  router forwards an unmodelled field to the upstream (`debug.echo_upstream_body` showed `verbosity: "low"` reach an
 *  upstream Responses body as `text.verbosity`). The user's own body merges last and wins every key it states, so a
 *  computed field it owns is not written at all. */
function openRouterShape(req: OpenAiCompatChatRequest, turn: TurnKnobs<OpenRouterSpelling>, key: string, includeReasoning: boolean): TurnShape {
  const { connection } = req;
  const { knobs, sampling } = turn;
  const owned = ownedBodyKeysOf(connection);
  const strict = plannedStrict(turn.plan);
  const compression =
    req.params.providerContextCompression === true
      ? { id: CONTEXT_COMPRESSION_PLUGIN, enabled: true, engine: MIDDLE_OUT_ENGINE }
      : { id: CONTEXT_COMPRESSION_PLUGIN, enabled: false };
  const providerOptions: SharedV4ProviderOptions = {
    [key]: { ...(strict !== undefined ? { strictJsonSchema: strict } : {}) } satisfies OpenAICompatibleLanguageModelChatOptions,
  };
  return {
    options: {
      ...standardSampling(sampling.options, includeReasoning ? knobs.maxOutputTokens : knobs.replayMaxOutputTokens),
      ...plannedOptions(turn.plan),
      providerOptions,
    },
    extraBody: {
      ...sampling.body,
      ...routerSession(req, owned),
      // The reasoning block stays outside the SDK's options: it sends `max`, which no typed effort set holds (`openRouterBlock`).
      ...(includeReasoning && turn.reasoning.block !== undefined ? { reasoning: { ...turn.reasoning.block } } : {}),
      ...(turn.automaticCache === null ? {} : { cache_control: { ...turn.automaticCache.directive } }),
      ...(knobs.verbosity !== undefined ? { verbosity: knobs.verbosity } : {}),
      ...upstreamRoutingBody(connection, turn.upstreamPin),
      [PLUGINS_KEY]: [compression],
      ...(turn.parallelOff || turn.plan.parallelToolCalls === false ? { parallel_tool_calls: false } : {}),
    },
  };
}

/** The effort the LAST attempt's options carried, read off the shape (never recomputed from the knobs):
 *  the router block — the body's `reasoning.effort` (`"none"` when off; a budget or the mandatory
 *  replay carries no effort word ⇒ `null`); openai-compatible — the V4 `reasoning` word when the row spells
 *  `reasoning_effort`, `none` where the template kwarg alone spelled thinking off, else nothing was sent ⇒ `null`. A
 *  native route records what its own body carried: Ollama's `think` as sent, where `false` is off and `true` is on at
 *  no level. That is what was asked, not what ran. */
function appliedEffortOf(
  shape: TurnShape | undefined,
  channel: ChatCompletionsReasoningSpelling["channel"],
  nativeBody: Readonly<Record<string, unknown>> | undefined,
  sentBody: unknown,
): IntentEffortLevel | null {
  if (nativeBody !== undefined) {
    const think = nativeBody[OLLAMA_THINK_KEY];
    return think === false ? EFFORT_OFF : effortWordOf(think);
  }
  if (shape === undefined) {
    return null;
  }
  if (channel === "openrouter-block") {
    const reasoning = shape.extraBody["reasoning"];
    return isPlainObject(reasoning) ? effortWordOf(reasoning["effort"]) : null;
  }
  // The SDK's own model table can rewrite the planned word (it sends `none` for a tools turn it knows the route refuses
  // thinking on), so the body it built is what the turn applied.
  const sent = isPlainObject(sentBody) ? effortWordOf(sentBody[CHAT_BODY_KEY.reasoningEffort]) : null;
  if (sent !== null) {
    return sent;
  }
  return shape.templateOff === true ? EFFORT_OFF : effortWordOf(shape.options.reasoning);
}

// ── the stream ────────────────────────────────────────────────────────────────────────────────────────────

interface StreamOnceArgs {
  readonly scheduleTimeout: ScheduleOp;
  readonly call: ModelCall;
  readonly options: LanguageModelV4CallOptions;
  readonly req: OpenAiCompatChatRequest;
  readonly label: string;
  readonly now: Clock;
  readonly markCommitted: () => void;
  /** The attempt's raw-chunk tap: reads the vendor's refusal and witnesses a delta key no table names. */
  readonly onRaw: RawTap["onRaw"];
  readonly claimsText: RawTap["claimsText"];
  readonly onFirstDelta: (at: number) => void;
  /** The response headers the V4 stream result exposes — before the first part, once per attempt. */
  readonly onResponse: (headers: SharedV4Headers | undefined) => void;
  /** The body the SDK built for the attempt, before the wire. */
  readonly onRequest: (body: unknown) => void;
}

async function streamOnce(args: StreamOnceArgs): Promise<StreamDrain> {
  const { call, req, label, markCommitted } = args;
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
  try {
    const model = languageModelFor(call);
    const { stream, response, request } = await model.doStream({ ...args.options, includeRawChunks: true, abortSignal: idle.signal });
    args.onRequest(request?.body);
    args.onResponse(response?.headers);
    return await drainStream(stream, {
      label,
      // The SDK hands over a chunk's `error` object as the part's payload; it carries `message` as a refusal body does.
      errorWords: (payload) => refusalWords({ error: payload }, resolvedScrubSet(req.connection)),
      onRaw: args.onRaw,
      claimsText: args.claimsText,
      onPart: idle.reset,
      onText: (text): void => {
        commit();
        onDelta?.({ kind: "text", text });
      },
      onReasoning: (text): void => {
        commit();
        onDelta?.({ kind: "reasoning", text });
      },
    });
  } finally {
    idle.dispose();
  }
}

/** The openrouter mandatory-reasoning strip-and-replay-once: where the plan names the replay (an `effort:"none"`
 *  block), an endpoint that rejects it gets ONE replay with the block omitted, and the turn is told the plan's
 *  warning; every other failure propagates verbatim. */
async function drainWithReplay(
  run: (includeReasoning: boolean) => Promise<StreamDrain>,
  replay: OpenRouterSpelling["replay"],
  warnings: ResolvedWarning[],
): Promise<StreamDrain> {
  try {
    return await run(true);
  } catch (err) {
    if (replay !== undefined && isMandatoryReasoningRejection(err)) {
      warnings.push(replay.warning);
      return await run(false);
    }
    throw err;
  }
}

/** The turn's shape, with the logprob ask every dialect writes into the raw body (`packages/inference/src/backends/wire/logprobs.ts`). */
function chatShapeOf(args: Parameters<typeof dialectShapeOf>[0]): TurnShape {
  const shape = dialectShapeOf(args);
  return { ...shape, extraBody: { ...shape.extraBody, ...chatLogprobsBody(args.turn.knobs.logprobs) } };
}

/** The planner chose the spelling, the route's transport chooses the SDK that writes it. */
function dialectShapeOf(args: {
  readonly req: OpenAiCompatChatRequest;
  readonly turn: TurnKnobs;
  readonly spelling: ChatCompletionsReasoningSpelling;
  readonly transport: ReturnType<typeof transportFactsOf>;
  readonly prefix: ReturnType<typeof prefixOptions>;
  readonly key: string;
  readonly warnings: ResolvedWarning[];
  readonly includeReasoning: boolean;
}): TurnShape {
  const { spelling, prefix } = args;
  if (spelling.channel === "openrouter-block") {
    return withPrefixBody(openRouterShape(args.req, { ...args.turn, reasoning: spelling }, args.key, args.includeReasoning), prefix.body);
  }
  const turn = { ...args.turn, reasoning: spelling };
  return args.transport.chatOptions === "openai"
    ? openAiNativeShape(turn, prefix.implicit)
    : withPrefixBody(openAiCompatibleShape(turn, args.key), prefix.body);
}

function prefixOptions(
  policy: CachePolicy,
  generation: GenerationCapability,
  chatId: OpenAiCompatChatRequest["chatId"],
): { readonly splitSystem: boolean; readonly body: Record<string, unknown>; readonly implicit: ChatPromptCacheFields } {
  const implicit = implicitPromptCacheFields(policy, generation, chatId, "chat-completions");
  const common = {
    ...(implicit.retention === null ? {} : { prompt_cache_retention: implicit.retention }),
    ...(implicit.key === null ? {} : { prompt_cache_key: implicit.key }),
  };
  // A marker plan splits the system prompt so its static part can carry its own marker.
  const splitSystem = policy.prefix.action === "markers";
  return implicit.breakpoint === null
    ? { splitSystem, body: common, implicit }
    : { splitSystem, body: { ...common, prompt_cache_options: implicit.breakpoint }, implicit };
}

/** One chat-completions turn as compose plans it, beside the cache policy and the prompt layout its ask read. */
interface ChatCompletionsTurnPlan {
  readonly policy: ReturnType<typeof resolveCachePolicy>;
  readonly prefix: ReturnType<typeof prefixOptions>;
  readonly plan: WirePlan;
  readonly composed: ComposedTurn<"chat-completions"> | ComposeRefusal;
}

/** Compose a chat-completions turn without sending it. The runner sends this plan, and the route selector composes
 *  the same plan to decide whether this route carries the turn, so both read one ask. */
export function planChatCompletionsTurn(req: OpenAiCompatChatRequest): ChatCompletionsTurnPlan {
  const { connection } = req;
  const generation = generationOf(connection, `${connection.providerId} chat (${connection.model})`);
  const policy = resolveCachePolicy({
    context: cachePolicyContextOf(connection, responseReplaySupportedFor(connection)),
    generation: generationReadOf(connection),
    preset: req.params.responseCache,
    request: req.responseCache,
    requestedDepth: req.cacheBreakpointDepth,
    requestedRoleHandling: req.params.advanced?.roleHandling,
  });
  const prefix = prefixOptions(policy.plan, generation, req.chatId);
  const plan = buildWirePlan({
    systemPrompt: req.systemPrompt,
    history: req.history,
    splitSystem: prefix.splitSystem,
  });
  const composed = composeTurn("chat-completions", connection, generation, {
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
    cache: policy,
  });
  return { policy, prefix, plan: replayedPlan(plan, composed), composed };
}

/** Runs one chat-completions turn — the only api this wire speaks (`WIRE_DEFS["openai-compat"].apis`). */
export async function runOpenAiCompatChatTurn(req: OpenAiCompatChatRequest, deps: OpenAiCompatChatDeps): Promise<ChatResult> {
  const { connection } = req;
  const label = `${connection.providerId} chat (${connection.model})`;
  const generation = generationOf(connection, label);
  const transport = transportFactsOf(connection);
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const startedAt = deps.now();
  let firstDeltaAt: number | undefined;
  // What the answering ATTEMPT established (a box, not `let`s: both are assigned inside callbacks, and TypeScript
  // narrows a `let` read after an `await` to its initializer): the shape it was built with — the mandatory-reasoning
  // replay rebuilds it without the reasoning block, so the applied effort is read off THIS, never the first
  // attempt's intent — and the rate-limit snapshot off its response headers.
  const attempt: {
    shape: TurnShape | undefined;
    nativeBody: Readonly<Record<string, unknown>> | undefined;
    sentBody: unknown;
    rateLimit: RateLimitSnapshot | null;
    requestIds: RequestIds | null;
    responseCache: ResponseCache | undefined;
    tap: RawTap | undefined;
    logprobs: LogprobTap | undefined;
  } = {
    shape: undefined,
    nativeBody: undefined,
    sentBody: undefined,
    rateLimit: null,
    requestIds: null,
    responseCache: undefined,
    tap: undefined,
    logprobs: undefined,
  };
  const secrets = resolvedScrubSet(connection);
  // Composed once per turn, never per attempt: a retry or the mandatory-reasoning replay must not warn twice.
  const planned = planChatCompletionsTurn(req);
  if (!planned.composed.ok) {
    throw composeRefusalError(planned.composed, connection, label);
  }
  const { policy, prefix, plan } = planned;
  const composed = planned.composed;
  const cachePlan = explicitCachePlan(policy.plan);
  const automaticCache = automaticCachePlan(policy.plan);
  const { knobs, structured } = composed;
  const warnings: ResolvedWarning[] = [
    ...composed.warnings,
    ...ownServerRefusals(connection),
    ...requestFieldWarnings(req, CHAT_REQUEST_WITNESS["openai-compat"]["chat-completions"]),
  ];
  if (plan.toolResultErrorDropped) {
    warnings.push({ code: "tool_result_error_dropped", message: "tool-result isError ignored: the OpenAI-shaped chat wire has no tool-result error field" });
  }
  const cache = placeCache({ plan, req, cachePlan, generation, log, automaticCache });
  const prompt = plan.prompt;
  const forbiddenIsNotCredentialVerdict = connection.features.forbiddenIsNotCredentialVerdict === true;
  const classify = (err: unknown): ProviderError => {
    // SECURITY: an error the stream drain already typed (an error frame's status) meets the same 403 rule as one from
    // before the stream, or a frame that only refuses the request would strike the stored key.
    if (err instanceof ProviderError) {
      return forbiddenAsRefusal({ error: err, classified: err, label, secrets, forbiddenIsNotCredentialVerdict });
    }
    const classified = withSchemaRejection(providerErrorFromHttp(err, label, { secrets, wire: connection.wire, now: deps.now }), err, {
      log,
      model: connection.model,
      mode: structured.mode,
      secrets,
    });
    return (
      spelledServerRefusal({ connection, error: err, classified, label, carriesTools: req.tools !== undefined }) ??
      forbiddenAsRefusal({ error: err, classified, label, secrets, forbiddenIsNotCredentialVerdict })
    );
  };
  const live = createLiveEvents(req.onEvent, deps.now);
  const retryOpts = {
    onRetry: live.onRetry,
    scheduleTimeout: deps.scheduleTimeout,
    signal: req.signal,
    now: deps.now,
    random: deps.random,
    ...(deps.addSpanEvent !== undefined ? { addSpanEvent: deps.addSpanEvent } : {}),
  };

  // A word-keyed logit bias and the banned phrases resolve once per turn, from the cache where held (one tokenize
  // call per new word).
  const biased = await resolveWordBias({ sampling: knobs.sampling, connection, lexicon: deps.tokens, warnings, signal: req.signal });
  const sampling = await resolveBannedPhrases({ sampling: biased, connection, lexicon: deps.tokens, warnings, signal: req.signal });
  const turnKnobs: TurnKnobs = {
    automaticCache,
    upstreamPin: policy.plan.prefix.upstreamPin,
    knobs,
    sampling: spellSampling(composed.sampling, { sampling, thinking: composed.reasoning.resolved.enabled, speakerNames: req.speakerNames }, warnings),
    reasoning: composed.reasoning.spelling,
    plan: structured,
    parallelOff: composed.tools.parallelOff,
  };
  const spelling = composed.reasoning.spelling;
  const chatBody = plannedChatBody(composed);
  // The one key derivation this wire writes `providerOptions` under and the compatible SDK files vendor metadata
  // under. The fold reads the same value back, so the bag cannot land under a spelling the reader never asks for.
  const providerMetadataKey = sdkKeyOf(connection);
  const onNativeBody = (body: Readonly<Record<string, unknown>>): void => {
    attempt.nativeBody = body;
  };
  // A model that states the pair it writes its reasoning under splits by that pair: it is what the reply carries, where a
  // preset's or side generation's pair is a guess for a model that states none.
  const reasoningTags = generation.reasoning.inlineTags ?? req.reasoningTags;
  const run = (includeReasoning: boolean): Promise<StreamDrain> =>
    runWithPreCommitRetry(
      (markCommitted) => {
        // The planner chose the spelling; the route's transport chose the SDK that writes it.
        const shape = chatShapeOf({ req, turn: turnKnobs, spelling, transport, prefix, key: providerMetadataKey, warnings, includeReasoning });
        attempt.shape = shape;
        const call: ModelCall = {
          cachePolicy: policy.plan,
          responseCache: req.responseCache,
          responseCacheSettings: req.params.responseCache,
          connection,
          deps: deps.transport,
          label,
          api: req.api,
          chatId: req.chatId,
          buddyStep: req.buddyStep,
          turnId: knobs.turnId,
          plan,
          chatBody,
          onNativeBody,
          foldSameRole: policy.plan.prefix.preservesBlockEnds,
          replyImages: knobs.replyImages,
          ...(generation.image?.detail === true ? { imageDetail: req.attachmentQuality?.imageDetail ?? DEFAULT_ATTACHMENT_QUALITY.imageDetail } : {}),
          warnings,
          extraBody: shape.extraBody,
          cacheMarkers: cache.patches,
          ...(reasoningTags !== undefined ? { reasoningTags } : {}),
        };
        // Per attempt: a redial must not inherit the first attempt's words.
        const tap = chatCompletionsTap({
          handling: transport.deltaHandling,
          fingerprint: transport.fingerprint,
          reasoningKeys: connection.features.reasoningKeys,
          samplerKnobOfKey: (key) => samplerKnobOfKey(connection.features, key),
        });
        attempt.tap = tap;
        const logprobs = logprobTap("chat-completions", knobs.logprobs);
        attempt.logprobs = logprobs;
        return streamOnce({
          scheduleTimeout: deps.scheduleTimeout,
          call,
          options: { ...shape.options, prompt },
          req,
          label,
          now: deps.now,
          markCommitted,
          onRaw: (raw) => {
            tap.onRaw(raw);
            logprobs.onRaw(raw);
          },
          claimsText: tap.claimsText,
          onFirstDelta: (at) => {
            firstDeltaAt = at;
          },
          onRequest: (body) => {
            attempt.sentBody = body;
          },
          onResponse: (headers) => {
            attempt.rateLimit = rateLimitFromHeaders(headers, deps.now());
            attempt.requestIds = requestIdsFromHeaders(headers);
            live.onResponse();
            attempt.responseCache = speaksResponseReplay(connection) ? responseCacheOf(headers, secrets) : undefined;
          },
        });
      },
      classify,
      retryOpts,
    );

  // THE TYPED-FAILURE BOUNDARY. `runWithPreCommitRetry` re-throws the ORIGINAL error on purpose (its JSDoc
  // states it: the classification is only the retry policy's input, and the openai-compat replay below peels
  // `responseBody`/`cause` off that raw object, which `providerErrorFromHttp` would have scrubbed away). But
  // every streaming-chat failure then escapes the package RAW, breaking the one thing `contract/errors.ts`
  // promises: "ONE error class across every task so a consumer catches a single type regardless of which
  // backend threw". A cancelled turn surfaces a bare `DOMException: AbortError` here while the agent-sdk and
  // local-light wires surface `ProviderError{kind:"aborted"}`, and `entry/compose/chat.ts` hands the rejection
  // straight on without normalising. So the classify happens HERE, outside everything that needs the raw
  // error and inside nothing that does. `classify` returns an existing `ProviderError` untouched.
  const drained = await drainWithReplay(run, spelling.channel === "openrouter-block" ? spelling.replay : undefined, warnings).catch((err: unknown): never => {
    throw classify(err);
  });
  const finishedAt = deps.now();
  // The vendor's refusal rides its own channel the SDK strips, and a delta key no table names is witnessed here.
  const { drain, events: refusals } = foldTap({
    tap: attempt.tap,
    drained,
    model: connection.model,
    at: finishedAt,
    label,
    route: connection.route,
    providerMetadataKey,
    warnings,
    log,
    logged: deps.loggedWitnesses,
  });
  // A server notice sent as a reply ends the turn as a refusal before anything reads it as the model's words.
  const notice = spelledReplyRefusal({ connection, reply: drain.reply, usage: drain.usage, label, secrets });
  if (notice !== null) {
    throw notice;
  }
  // The SDK's OWN drops, folded into the same array as the funnel's before the result is built.
  warnings.push(...sdkWarnings(drain.warnings), ...cutCallWarnings(drain, composed.chosen, label));
  warnings.push(...servicePricedStandard(attempt.tap?.serviceTier(), connection));
  const folded = toChatResult(drain, {
    model: connection.model,
    providerId: connection.providerId,
    wire: connection.wire,
    route: connection.route,
    connectionId: connection.connectionId,
    providerMetadataKey,
    generation,
    maxOutputTokens: knobs.maxOutputTokens,
    startedAt,
    firstDeltaAt,
    now: finishedAt,
    measuredCost: reportedCostOf(drain.usage?.raw),
    responseCache: attempt.responseCache,
    pricing: connection.features.pricing,
    cacheWriteTtl: composed.cache.prefix.ttl,
    // The provider's response id: OpenRouter's `gen-…` (the cost-settlement key) or an endpoint's own
    // `chatcmpl-…` — both opaque provenance on the row.
    generationId: drain.responseId ?? null,
    appliedEffort: appliedEffortOf(attempt.shape, spelling.channel, attempt.nativeBody, attempt.sentBody),
    rateLimit: attempt.rateLimit,
    requestIds: attempt.requestIds,
    warnings,
    logprobs: attempt.logprobs?.tokens(),
  });
  const canary = rateLimitCanaryEvent(attempt.rateLimit, finishedAt);
  await observeChatResult(req, folded);
  const extra = [...refusals, ...(canary === null ? [] : [canary])];
  const turn: ChatResult = structuredChatResult(extra.length === 0 ? folded : { ...folded, events: [...folded.events, ...extra] }, structured);
  if (attempt.rateLimit !== null) {
    log.emit(attempt.rateLimit.status === "allowed" ? "debug" : "warn", "provider.rate_limit", { turnId: knobs.turnId, ...attempt.rateLimit });
  }
  // The receipt's gate is the PLACEMENT, not the dialect: `placeCache` runs for every dialect whose
  // resolved plan says markers (curated openai rows spell `prompt_cache_breakpoint` themselves; OpenRouter
  // rides the SDK's `cache_control` path), so the OR-dialect gate once hid this line from exactly the rows
  // the curator marked explicit-cache while the span below reported their breakpoints.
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
    ...(breakpointsPlaced > 0
      ? {
          cache: {
            breakpointsPlaced,
            breakpointOffsets: cache.written.historyDepths,
          },
        }
      : {}),
    ...(knobs.verbosity !== undefined ? { sentVerbosity: knobs.verbosity } : {}),
  });
  // The turn's timeline, same three events as the direct wire (the trace must read the same on both).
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
