// ONE chat turn on the openai-compat wire over a V4 `doStream`. The turn: the shared prompt builder lays out the wire
// plan, the composed plan (`plan/compose.ts`) decides the knobs, reasoning, prefill stamp and structured carriers
// ONCE, the placer decides the cache breakpoints (openrouter on an Anthropic route), the dialect's option builder
// emits what the SDK models natively, the transport's hooks shape the rest of the body, the shared reducer drains the stream, and the
// result mapper folds usage/cost/finish onto the one `ChatResult` record. Pre-commit retry + the
// openrouter mandatory-reasoning strip-and-replay-once ride `runWithPreCommitRetry`; every degrade is a
// `warning` event (D41).

import type { OpenAILanguageModelChatOptions } from "@ai-sdk/openai";
import type { OpenAICompatibleLanguageModelChatOptions } from "@ai-sdk/openai-compatible";
import type { JSONObject, LanguageModelV4CallOptions, SharedV4Headers, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { OpenRouterProviderOptions } from "@openrouter/ai-sdk-provider";
import type { CachePolicy, Dialect, GenerationCapability, ResolvedWarning, ResponseCache } from "@orb/contracts/inference";
import { cacheMinTokensOf, DEFAULT_ATTACHMENT_QUALITY } from "@orb/contracts/inference";
import type { IntentEffortLevel } from "@orb/contracts/preset";
import { errorMessage } from "@orb/kit/error-message";
import type { JsonValue } from "@orb/kit/json";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import { z } from "zod";
import type { ChatResult, OpenAiCompatChatRequest, RateLimitSnapshot, Resolved, ResolvedChatKnobs } from "#contract";
import { generationOf, generationReadOf, ProviderError } from "#contract";
import type { ChatCompletionsReasoningSpelling, ComposedTurn, ComposeRefusal } from "#src/contract/compose.ts";
import { EFFORT_OFF } from "#src/contract/compose.ts";
import type { ProviderLogger } from "#src/contract/http.ts";
import type { ModelCall, OpenAiCompatChatDeps } from "#src/contract/openai-backend.ts";
import type { StructuredPlan } from "#src/contract/structured.ts";
import type { StreamDrain, WirePlan } from "#src/contract/v4.ts";
import type { CacheWriteReceipt, ExplicitCachePlan, OpenRouterRouting } from "#src/contract/wire.ts";
import { isJsonObject } from "#src/contract/wire.ts";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { resolveCachePolicy } from "#src/plan/cache.ts";
import { composeRefusalError, composeTurn, plannedChatBody } from "#src/plan/compose.ts";
import { structuredChatResult } from "#src/plan/reply.ts";
import type { SpelledSampling } from "#src/plan/sampling.ts";
import { spellSampling } from "#src/plan/sampling.ts";
import { extractHttpErrorDiagnostic, forbiddenAsRefusal, providerErrorFromHttp, refusalWords, withSchemaRejection } from "../http/error-classify.ts";
import { observeChatResult } from "../http/generation-observation.ts";
import { turnAbortSignal } from "../http/idle-timeout.ts";
import { createLiveEvents } from "../http/live-events.ts";
import { providerLogger } from "../http/provider-log.ts";
import { rateLimitCanaryEvent, rateLimitFromHeaders } from "../http/rate-limit-headers.ts";
import type { ImplicitPromptCacheFields } from "../http/response-cache.ts";
import { cachePolicyContextOf, effectiveDialectOf, implicitPromptCacheFields, responseCacheOf } from "../http/response-cache.ts";
import { runWithPreCommitRetry } from "../http/retry.ts";
import { NO_PROVIDER_SECRETS, resolvedScrubSet } from "../http/sanitize.ts";
import { emitTurnSpanEvents } from "../http/turn-span.ts";
import { plannedOptions, standardSampling } from "../v4/options.ts";
import { buildWirePlan, withMessageOptions } from "../v4/prompt.ts";
import { emitTurnReceipts, measuredCostOf, sdkWarnings, toChatResult } from "../v4/result.ts";
import { drainStream } from "../v4/stream.ts";
import { effortWordOf } from "../wire/applied-effort.ts";
import { automaticCachePlan, effectiveProviderRouting, explicitCachePlan, isAnthropicModel, placeExplicitCacheMarkers } from "../wire/cache-control.ts";
import { CHAT_REQUEST_WITNESS, requestFieldWarnings } from "../wire/chat-request-witness.ts";
import { languageModelFor, sdkKeyOf } from "./model.ts";
import type { RawTap } from "./raw-tap.ts";
import { chatCompletionsTap, foldTap } from "./raw-tap.ts";
import { isMandatoryReasoningRejection } from "./reasoning.ts";
import { resolveBannedPhrases, resolveWordBias } from "./tokens.ts";

/** llama.cpp server refuses `tools[]` under `--no-jinja` while its `/props` still reports the template's tool
 *  support, so the reader cannot see it coming; the 400 is the first signal and it must read as the fix. */
const JINJA_TOOLS_RE = /requires --jinja flag/iu;
const JINJA_TOOLS_MESSAGE =
  "this llama.cpp server runs without --jinja, so tool calls are off; start it with --jinja, or under Advanced press Override on tool calls and choose no";
/** A chat template refusing the conversation's message roles, in the words the common templates raise with
 *  (Qwen's "System message must be at the beginning.", Llama/Mistral's "roles must alternate"). llama.cpp, vLLM
 *  and Ollama's native mode all render the template server-side and hand the exception back, llama.cpp as a 500. */
const TEMPLATE_ROLE_RE = /system message must be at the beginning|roles must alternate|unexpected message role|system role (?:is )?not supported/iu;
/** The fix names the preset control that decides where a system row may sit (Prompt tab · Message handling). */
const TEMPLATE_ROLE_MESSAGE =
  "the model's chat template refused this conversation's message roles; in the preset's Prompt tab, set Message handling › Adjacent-role merging to a stricter level";
const CONTEXT_COMPRESSION_PLUGIN = "context-compression";
const MIDDLE_OUT_ENGINE = "middle-out";
const OLLAMA_THINK_KEY = "think";
const SESSION_ID_HEADER = "x-session-id";
const SESSION_ID_MAX_LENGTH = 256;
const openRouterSessionSchema = z.string().max(SESSION_ID_MAX_LENGTH);

/** The openrouter routing-prefs shape a connection's `extras.provider` may carry (snake_case, OR's own
 *  vocabulary — validated here, the ONE reader). A malformed block is dropped loudly, never sent. */
const openRouterRoutingSchema = z
  .object({
    order: z.array(z.string()),
    allow_fallbacks: z.boolean(),
    require_parameters: z.boolean(),
    data_collection: z.enum(["allow", "deny"]),
    only: z.array(z.string()),
    ignore: z.array(z.string()),
    quantizations: z.array(z.string()),
    sort: z.enum(["price", "throughput", "latency"]),
    max_price: z.record(z.string(), z.union([z.number(), z.string()])),
  })
  .strip()
  .partial();

function upstreamText(error: unknown): string {
  const diag = extractHttpErrorDiagnostic(error, NO_PROVIDER_SECRETS);
  return `${diag.body ?? ""} ${diag.cause ?? ""} ${errorMessage(error)}`;
}

// True when the upstream 400 is llama.cpp refusing `tools[]` on a server started without `--jinja`.
function isJinjaToolsRefusal(error: unknown): boolean {
  return JINJA_TOOLS_RE.test(upstreamText(error));
}

/** The server's own text for a refusal this file re-voices, so a reader can still see what it said. */
const TEMPLATE_DETAIL_LIMIT = 200;

/** A template-role refusal as the fix it needs: not retryable (the same rows fail the same way), and naming the
 *  preset control, with the matched refusal phrase quoted (not the server's whole message). */
function templateRoleRefusal(error: unknown, label: string, classified: ProviderError): ProviderError | null {
  const match = TEMPLATE_ROLE_RE.exec(upstreamText(error));
  if (match === null) {
    return null;
  }
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: `${label}: ${TEMPLATE_ROLE_MESSAGE} (the server said: ${match[0].slice(0, TEMPLATE_DETAIL_LIMIT)})`,
    ...(classified.apiErrorStatus !== undefined ? { apiErrorStatus: classified.apiErrorStatus } : {}),
    cause: classified,
  });
}

// ── cache placement (OpenRouter explicit-cache routes) ────────────────────────────────────────────────────────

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
  readonly anthropicRoute: boolean;
  readonly automaticCache: ExplicitCachePlan | null;
}): CachePlacement {
  const { plan, req, generation, log } = args;
  const placed = placeExplicitCacheMarkers({
    plan: args.cachePlan,
    systemMinTokens: args.anthropicRoute ? 0 : cacheMinTokensOf(generation),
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

type OpenRouterSpelling = Extract<ChatCompletionsReasoningSpelling, { readonly channel: "openrouter" }>;
type CompatibleSpelling = Extract<ChatCompletionsReasoningSpelling, { readonly channel: "compatible" }>;

/** The turn's composed knobs and spellings, computed once per turn (never per attempt). */
interface TurnKnobs<S extends ChatCompletionsReasoningSpelling = ChatCompletionsReasoningSpelling> {
  readonly automaticCache: ExplicitCachePlan | null;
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

type TurnShape = {
  readonly options: Omit<LanguageModelV4CallOptions, "prompt" | "abortSignal">;
  readonly extraBody: Record<string, unknown>;
} & (
  | { readonly openRouterChat: NonNullable<ModelCall["openRouterChat"]>; readonly templateOff?: never }
  | { readonly openRouterChat?: never; readonly templateOff?: boolean | undefined }
);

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
function openAiNativeShape(turn: TurnKnobs<CompatibleSpelling>, implicit: ImplicitPromptCacheFields): TurnShape {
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

/** THE OPENROUTER PLUGIN UNION, validated against the provider's own `OpenRouterChatSettings.plugins`
 *  shape (`@openrouter/ai-sdk-provider@3.1.0`) — five ids, each with its own fields. Spelled here
 *  because this file is the ONE reader of `extras` on this transport; a malformed entry drops loudly and is
 *  never sent. `response-healing` is the reason this door is worth opening: it is OpenRouter's server-side
 *  repair for the malformed JSON our non-streaming structured task otherwise has to re-ask for. */
const openRouterPluginSchema = z.discriminatedUnion("id", [
  z
    .object({ id: z.literal("web"), max_results: z.number().int().positive().optional(), search_prompt: z.string().optional(), engine: z.string().optional() })
    .strip(),
  z
    .object({
      id: z.literal("file-parser"),
      max_files: z.number().int().positive().optional(),
      pdf: z.object({ engine: z.string().optional() }).strip().optional(),
    })
    .strip(),
  z.object({ id: z.literal("moderation") }).strip(),
  z.object({ id: z.literal("response-healing") }).strip(),
  z.object({ id: z.literal("auto-router"), allowed_models: z.array(z.string()).optional() }).strip(),
]);

/** OR's request DEBUG block (`debug.echo_upstream_body`, `@openrouter/ai-sdk-provider@3.1.0`) — the `debug`
 *  extras door. `echo_upstream_body` makes OpenRouter return, as the FIRST SSE frame, the body it actually
 *  sent upstream after routing and caching: the only way to see what a routed provider received rather than
 *  what we asked OR for. It is a REQUEST BODY field and its payload rides the ordinary stream, so the wire
 *  capture's own reply tap (`WIRE_CAPTURE_REPLY`, `backends/v4/fetch.ts` control 4b) is what surfaces it —
 *  the SDK's `includeRawChunks` is NOT involved, and deliberately not taken (that file's header records why).
 *  Streaming-only per the dist's own note; a non-streaming call simply gets nothing back. */
const openRouterDebugSchema = z.object({ echo_upstream_body: z.boolean().optional() }).strip();

/** OR's built-in web-search options (`web_search_options`, `@openrouter/ai-sdk-provider@3.1.0`) — a sibling of the `web`
 *  plugin, not a duplicate of it: the plugin ADDS search to a model that has none, these options configure a
 *  model whose own search is native. */
const openRouterWebSearchSchema = z
  .object({
    max_results: z.number().int().positive().optional(),
    search_prompt: z.string().optional(),
    engine: z.string().optional(),
  })
  .strip();

/** THE PLUGIN MERGE: the turn-owned context-compression entry FIRST, then the user's declared
 *  plugins. Order is the precedence, and compression leads on purpose — it is the one plugin whose value
 *  this layer decides (off `params.providerContextCompression`), so a user entry re-declaring
 *  `context-compression` must not silently take the turn's decision away. Such an entry is dropped with the
 *  belt's own `custom_parameters_ignored` code: a hosted row's allowlist never takes a modelled knob (D311). */
function mergePlugins(compression: JSONObject, extras: Resolved["extras"], warnings: ResolvedWarning[]): readonly JSONObject[] {
  const declared = extras?.["plugins"];
  if (declared === undefined) {
    return [compression];
  }
  // The turn-owned entry is stripped BEFORE the union parse, not after: `context-compression` is deliberately
  // absent from the modelled union, so leaving a user's copy in would fail the WHOLE block with a generic
  // "not a plugin list" message instead of naming the one entry this layer owns.
  const list: readonly JsonValue[] = Array.isArray(declared) ? declared : [];
  const isOwn = (entry: JsonValue): boolean =>
    entry !== null && typeof entry === "object" && !Array.isArray(entry) && entry["id"] === CONTEXT_COMPRESSION_PLUGIN;
  if (list.some(isOwn)) {
    warnings.push({
      code: "custom_parameters_ignored",
      key: "plugins",
      message: `extras.plugins entry "${CONTEXT_COMPRESSION_PLUGIN}" ignored: the turn owns context compression (the preset's providerContextCompression knob)`,
    });
  }
  const parsed = z.array(openRouterPluginSchema).safeParse(Array.isArray(declared) ? list.filter((entry) => !isOwn(entry)) : declared);
  if (!parsed.success) {
    warnings.push({ code: "custom_parameters_ignored", key: "plugins", message: "extras.plugins ignored: not a list of openrouter plugin entries" });
    return [compression];
  }
  return [compression, ...parsed.data];
}

/** `web_search_options` off `extras`, validated; a malformed block drops loudly and is never sent. */
function webSearchOptions(extras: Resolved["extras"], warnings: ResolvedWarning[]): JSONObject | undefined {
  const declared = extras?.["web_search_options"];
  if (declared === undefined) {
    return;
  }
  const parsed = openRouterWebSearchSchema.safeParse(declared);
  if (!parsed.success) {
    warnings.push({
      code: "custom_parameters_ignored",
      key: "web_search_options",
      message: "extras.web_search_options ignored: not a valid openrouter web-search block",
    });
    return;
  }
  return parsed.data;
}

/** `debug` off `extras`, validated; a malformed block drops loudly and is never sent. */
function debugOptions(extras: Resolved["extras"], warnings: ResolvedWarning[]): JSONObject | undefined {
  const declared = extras?.["debug"];
  if (declared === undefined) {
    return;
  }
  const parsed = openRouterDebugSchema.safeParse(declared);
  if (!parsed.success) {
    warnings.push({ code: "custom_parameters_ignored", key: "debug", message: "extras.debug ignored: not a valid openrouter debug block" });
    return;
  }
  return parsed.data;
}

/** The two extras keys the openrouter transport MODELS (`provider` routing prefs, `models` fallback chain),
 *  validated here — a malformed block is dropped loudly, never sent. The Anthropic pin folds in when the
 *  user set no routing (`effectiveProviderRouting`). */
function openRouterExtras(
  connection: Resolved,
  warnings: ResolvedWarning[],
): { readonly routing: OpenRouterRouting | undefined; readonly models: readonly string[] | undefined } {
  const extras = connection.extras ?? {};
  const parsedRouting = extras["provider"] === undefined ? undefined : openRouterRoutingSchema.safeParse(extras["provider"]);
  if (parsedRouting?.success === false) {
    warnings.push({ code: "custom_parameters_ignored", key: "provider", message: "extras.provider ignored: not a valid openrouter routing block" });
  }
  const parsedModels = extras["models"] === undefined ? undefined : z.array(z.string()).min(1).safeParse(extras["models"]);
  if (parsedModels?.success === false) {
    warnings.push({ code: "custom_parameters_ignored", key: "models", message: "extras.models ignored: not a non-empty list of model ids" });
  }
  return {
    routing: effectiveProviderRouting(connection, parsedRouting?.success === true ? parsedRouting.data : undefined),
    models: parsedModels?.success === true ? parsedModels.data : undefined,
  };
}

function openRouterSession(req: OpenAiCompatChatRequest): Record<string, unknown> {
  const extras = req.connection.extras;
  const bodySession = extras?.["session_id"];
  const headerSession = new Headers(req.connection.transport?.headers).get(SESSION_ID_HEADER);
  if (bodySession !== undefined) {
    const parsed = openRouterSessionSchema.safeParse(bodySession);
    if (!parsed.success) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: "OpenRouter session_id must be a string of at most 256 characters" });
    }
    return { session_id: parsed.data };
  }
  if (headerSession !== null) {
    if (!openRouterSessionSchema.safeParse(headerSession).success) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: "OpenRouter x-session-id must be at most 256 characters" });
    }
    return {};
  }
  const cacheKey = extras?.["prompt_cache_key"];
  if (cacheKey !== undefined) {
    if (typeof cacheKey !== "string") {
      throw new ProviderError({ kind: "invalid", retryable: false, message: "OpenRouter prompt_cache_key must be a string" });
    }
    return { prompt_cache_key: cacheKey };
  }
  if (req.chatId === undefined) {
    return {};
  }
  return { session_id: req.chatId };
}

/** The openrouter transport: reasoning nested under `providerOptions.openrouter`, routing + the fallback
 *  chain off `extras`, the managed context-compression plugin, `parallel_tool_calls` beside a tools request,
 *  the hosted-common schema subset, `strict` caller-set only.
 *
 *  VERBOSITY RIDES `extraBody`. The OR provider models no verbosity option, but OR FORWARDS an
 *  unmodelled body field to the upstream — verified via `debug.echo_upstream_body`:
 *  `openai/gpt-5.4` with `extraBody: { verbosity: "low" }` produced an upstream Responses body carrying
 *  `text: { verbosity: "low" }`. The funnel has already gated it (`knobs.verbosity` is present only when the
 *  resolved capability advertises the level), so the old unconditional `verbosity_dropped` was a lie on
 *  every OR turn. */
function openRouterShape(req: OpenAiCompatChatRequest, turn: TurnKnobs<OpenRouterSpelling>, warnings: ResolvedWarning[], includeReasoning: boolean): TurnShape {
  const { connection } = req;
  const { knobs, sampling } = turn;
  const { routing, models } = openRouterExtras(connection, warnings);
  const strict = plannedStrict(turn.plan);
  const search = webSearchOptions(connection.extras, warnings);
  const debug = debugOptions(connection.extras, warnings);
  const compression =
    req.params.providerContextCompression === true
      ? { id: CONTEXT_COMPRESSION_PLUGIN, enabled: true, engine: MIDDLE_OUT_ENGINE }
      : { id: CONTEXT_COMPRESSION_PLUGIN, enabled: false };
  const providerOptions: SharedV4ProviderOptions = {
    [PROVIDER_OPTIONS_KEY.openrouter]: {
      // The reasoning block stays outside the bound subset: it sends `max`, which the SDK type lacks and its model
      // spreads into the body unvalidated (see `openRouterBlock`).
      ...(includeReasoning && turn.reasoning.block !== undefined ? { reasoning: { ...turn.reasoning.block } } : {}),
      ...((models !== undefined ? { models: [...models] } : {}) satisfies OpenRouterProviderOptions),
    },
  };
  return {
    options: {
      ...standardSampling(sampling.options, includeReasoning ? knobs.maxOutputTokens : knobs.replayMaxOutputTokens),
      ...plannedOptions(turn.plan),
      providerOptions,
    },
    extraBody: {
      ...sampling.body,
      ...openRouterSession(req),
      ...(turn.automaticCache === null ? {} : { cache_control: { ...turn.automaticCache.directive } }),
      ...(knobs.verbosity !== undefined ? { verbosity: knobs.verbosity } : {}),
      ...(routing !== undefined ? { provider: routing } : {}),
      // The turn-owned compression entry MERGED with the user's declared plugins (validated against the
      // provider dist's own five-id union); `web_search_options` is the sibling knob for a model whose
      // search is native. Both ride `extraBody` beside `provider` because that is where this transport
      // already puts every OR body field the SDK models at the MODEL level — one home, one merge order.
      plugins: mergePlugins(compression, connection.extras, warnings),
      ...(search !== undefined ? { web_search_options: search } : {}),
      ...(debug !== undefined ? { debug } : {}),
    },
    openRouterChat: {
      ...(turn.parallelOff || turn.plan.parallelToolCalls === false ? { parallelToolCalls: false } : {}),
      ...(strict !== undefined ? { strict } : {}),
    },
  };
}

/** The effort the LAST attempt's options carried, read off the shape (never recomputed from the knobs):
 *  openrouter — `providerOptions.openrouter.reasoning.effort` (`"none"` when off; a budget or the mandatory
 *  replay carries no effort word ⇒ `null`); openai-compatible — the V4 `reasoning` word when the row spells
 *  `reasoning_effort`, `none` where the template kwarg alone spelled thinking off, else nothing was sent ⇒ `null`. A
 *  native route records what its own body carried: Ollama's `think` as sent, where `false` is off and `true` is on at
 *  no level. That is what was asked, not what ran. */
function appliedEffortOf(shape: TurnShape | undefined, dialect: Dialect, nativeBody: Readonly<Record<string, unknown>> | undefined): IntentEffortLevel | null {
  if (nativeBody !== undefined) {
    const think = nativeBody[OLLAMA_THINK_KEY];
    return think === false ? EFFORT_OFF : effortWordOf(think);
  }
  if (shape === undefined) {
    return null;
  }
  if (dialect === "openrouter") {
    const reasoning = shape.options.providerOptions?.[PROVIDER_OPTIONS_KEY.openrouter]?.["reasoning"];
    return isJsonObject(reasoning) ? effortWordOf(reasoning["effort"]) : null;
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
  readonly onFirstDelta: (at: number) => void;
  /** The response headers the V4 stream result exposes — before the first part, once per attempt. */
  readonly onResponse: (headers: SharedV4Headers | undefined) => void;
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
    const { stream, response } = await model.doStream({ ...args.options, includeRawChunks: true, abortSignal: idle.signal });
    args.onResponse(response?.headers);
    return await drainStream(stream, {
      label,
      // The SDK hands over a chunk's `error` object as the part's payload; it carries `message` as a refusal body does.
      errorWords: (payload) => refusalWords({ error: payload }, resolvedScrubSet(req.connection)),
      onRaw: args.onRaw,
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

/** The turn's shape: the planner chose the spelling, the dialect chooses the SDK that writes it. */
function chatShapeOf(args: {
  readonly req: OpenAiCompatChatRequest;
  readonly turn: TurnKnobs;
  readonly spelling: ChatCompletionsReasoningSpelling;
  readonly dialect: Dialect;
  readonly prefix: ReturnType<typeof prefixOptions>;
  readonly key: string;
  readonly warnings: ResolvedWarning[];
  readonly includeReasoning: boolean;
}): TurnShape {
  const { spelling, prefix } = args;
  if (spelling.channel === "openrouter") {
    return withPrefixBody(openRouterShape(args.req, { ...args.turn, reasoning: spelling }, args.warnings, args.includeReasoning), prefix.body);
  }
  const turn = { ...args.turn, reasoning: spelling };
  return args.dialect === "openai" ? openAiNativeShape(turn, prefix.implicit) : withPrefixBody(openAiCompatibleShape(turn, args.key), prefix.body);
}

function prefixOptions(
  policy: CachePolicy,
  generation: GenerationCapability,
  anthropicRoute: boolean,
  chatId: OpenAiCompatChatRequest["chatId"],
): { readonly splitSystem: boolean; readonly body: Record<string, unknown>; readonly implicit: ImplicitPromptCacheFields } {
  const implicit = implicitPromptCacheFields(policy, generation, chatId);
  const common = {
    ...(implicit.retention === null ? {} : { prompt_cache_retention: implicit.retention }),
    ...(implicit.key === null ? {} : { prompt_cache_key: implicit.key }),
  };
  if (implicit.breakpoint === null) {
    return { splitSystem: anthropicRoute, body: common, implicit };
  }
  return {
    splitSystem: policy.prefix.action === "markers",
    body: { ...common, prompt_cache_options: implicit.breakpoint },
    implicit,
  };
}

/** The turn's word for the own-server features the resolver refused this metered row (`behavedFeatures`). */
function ownServerRefusals(connection: Resolved): readonly ResolvedWarning[] {
  const refused = connection.refusedOwnServerFeatures;
  return refused === undefined
    ? []
    : [
        {
          code: "own_server_features_ignored",
          message: `${refused.join(", ")} ignored: ${connection.providerId} is a metered service, and these drive the user's own server`,
          features: refused,
        },
      ];
}

/** One chat-completions turn as compose plans it, beside the cache policy and the prompt layout its ask read. */
interface ChatCompletionsTurnPlan {
  readonly anthropicRoute: boolean;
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
  const dialect = effectiveDialectOf(connection);
  const anthropicRoute = dialect === "openrouter" && isAnthropicModel(connection);
  const policy = resolveCachePolicy({
    context: cachePolicyContextOf(connection, dialect === "openrouter"),
    generation: generationReadOf(connection),
    preset: req.params.responseCache,
    request: req.responseCache,
    requestedDepth: req.cacheBreakpointDepth,
    requestedRoleHandling: req.params.advanced?.roleHandling,
  });
  const prefix = prefixOptions(policy.plan, generation, anthropicRoute, req.chatId);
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
    tools: req.tools,
    toolChoice: req.toolChoice,
    endsOnAssistant: plan.endsOnAssistant,
    prefillReasoning: req.prefillReasoning,
    cache: policy,
  });
  return { anthropicRoute, policy, prefix, plan, composed };
}

/** Runs one chat-completions turn — the only api this wire speaks (`WIRE_DEFS["openai-compat"].apis`). */
export async function runOpenAiCompatChatTurn(req: OpenAiCompatChatRequest, deps: OpenAiCompatChatDeps): Promise<ChatResult> {
  const { connection } = req;
  const label = `${connection.providerId} chat (${connection.model})`;
  const generation = generationOf(connection, label);
  const dialect = effectiveDialectOf(connection);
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
    rateLimit: RateLimitSnapshot | null;
    responseCache: ResponseCache | undefined;
    tap: RawTap | undefined;
  } = {
    shape: undefined,
    nativeBody: undefined,
    rateLimit: null,
    responseCache: undefined,
    tap: undefined,
  };
  const secrets = resolvedScrubSet(connection);
  // Composed once per turn, never per attempt: a retry or the mandatory-reasoning replay must not warn twice.
  const planned = planChatCompletionsTurn(req);
  if (!planned.composed.ok) {
    throw composeRefusalError(planned.composed, connection, label);
  }
  const { anthropicRoute, policy, prefix, plan } = planned;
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
  const cache = placeCache({ plan, req, cachePlan, generation, log, anthropicRoute, automaticCache });
  const prompt = withMessageOptions(plan.prompt, PROVIDER_OPTIONS_KEY.openrouter, cache.patches);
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
    if (req.tools !== undefined && isJinjaToolsRefusal(err)) {
      return new ProviderError({
        kind: "invalid",
        retryable: false,
        message: `${label}: ${JINJA_TOOLS_MESSAGE}`,
        ...(classified.apiErrorStatus !== undefined ? { apiErrorStatus: classified.apiErrorStatus } : {}),
        cause: classified,
      });
    }
    return templateRoleRefusal(err, label, classified) ?? forbiddenAsRefusal({ error: err, classified, label, secrets, forbiddenIsNotCredentialVerdict });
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
  const run = (includeReasoning: boolean): Promise<StreamDrain> =>
    runWithPreCommitRetry(
      (markCommitted) => {
        // The planner chose the spelling; the dialect chose the SDK that writes it.
        const shape = chatShapeOf({ req, turn: turnKnobs, spelling, dialect, prefix, key: providerMetadataKey, warnings, includeReasoning });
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
          requiresBetaRoute: composed.betaRoute,
          onNativeBody,
          foldSameRole: policy.plan.prefix.preservesBlockEnds,
          replyImages: knobs.replyImages,
          ...(generation.image?.detail === true ? { imageDetail: req.attachmentQuality?.imageDetail ?? DEFAULT_ATTACHMENT_QUALITY.imageDetail } : {}),
          warnings,
          extraBody: shape.extraBody,
          cacheMarkers: cache.patches,
          openRouterChat: shape.openRouterChat,
          ...(req.reasoningTags !== undefined ? { reasoningTags: req.reasoningTags } : {}),
        };
        // Per attempt: a redial must not inherit the first attempt's words.
        const tap = chatCompletionsTap({ dialect, reasoningKeys: connection.features.reasoningKeys });
        attempt.tap = tap;
        return streamOnce({
          scheduleTimeout: deps.scheduleTimeout,
          call,
          options: { ...shape.options, prompt },
          req,
          label,
          now: deps.now,
          markCommitted,
          onRaw: tap.onRaw,
          onFirstDelta: (at) => {
            firstDeltaAt = at;
          },
          onResponse: (headers) => {
            attempt.rateLimit = rateLimitFromHeaders(headers, deps.now());
            live.onResponse();
            attempt.responseCache = dialect === "openrouter" ? responseCacheOf(headers, secrets) : undefined;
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
  const drained = await drainWithReplay(run, spelling.channel === "openrouter" ? spelling.replay : undefined, warnings).catch((err: unknown): never => {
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
    route: `${connection.providerId} ${req.api}`,
    providerMetadataKey,
    warnings,
    log,
    logged: deps.loggedWitnesses,
  });
  // The SDK's OWN drops, folded into the same array as the funnel's before the result is built.
  warnings.push(...sdkWarnings(drain.warnings));
  const folded = toChatResult(drain, {
    model: connection.model,
    providerId: connection.providerId,
    providerMetadataKey,
    generation,
    maxOutputTokens: knobs.maxOutputTokens,
    startedAt,
    firstDeltaAt,
    now: finishedAt,
    measuredCost: measuredCostOf(drain.providerMetadata, drain.usage?.raw),
    responseCache: attempt.responseCache,
    pricing: connection.features.pricing,
    // The provider's response id: OpenRouter's `gen-…` (the cost-settlement key) or an endpoint's own
    // `chatcmpl-…` — both opaque provenance on the row.
    generationId: drain.responseId ?? null,
    appliedEffort: appliedEffortOf(attempt.shape, dialect, attempt.nativeBody),
    rateLimit: attempt.rateLimit,
    warnings,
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
