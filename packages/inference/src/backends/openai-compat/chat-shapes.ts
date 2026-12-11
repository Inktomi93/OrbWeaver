// The body shape a chat-completions turn takes on each dialect: the planner chose the spelling, and the route's
// transport chooses the SDK that writes it (the compatible package, `@ai-sdk/openai`, or the router's block). Also the
// prompt-cache prefix fields and the effort the sent shape applied.

import type { OpenAILanguageModelChatOptions } from "@ai-sdk/openai";
import type { OpenAICompatibleLanguageModelChatOptions } from "@ai-sdk/openai-compatible";
import type { LanguageModelV4CallOptions, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { CachePolicy, GenerationCapability, ImageDetail } from "@orb/contracts/inference";
import { DEFAULT_ATTACHMENT_QUALITY, PARALLEL_TOOL_CALLS_FIELD } from "@orb/contracts/inference";
import type { IntentEffortLevel } from "@orb/contracts/preset";
import { isPlainObject } from "@orb/kit/guards";
import type { ChatPromptCacheFields } from "#backends/http";
import { implicitPromptCacheFields } from "#backends/http";
import { plannedOptions, standardSampling } from "#backends/language-model";
import { chatLogprobsBody, contextCompressionBody, effortWordOf, upstreamRoutingBody } from "#backends/wire";
import type { OpenAiCompatChatRequest, ResolvedChatKnobs } from "#contract";
import type { ChatCompletionsReasoningSpelling } from "#src/contract/compose.ts";
import { EFFORT_OFF } from "#src/contract/compose.ts";
import type { StructuredPlan } from "#src/contract/structured.ts";
import { nativeFormatOf } from "#src/contract/structured.ts";
import type { ExplicitCachePlan } from "#src/contract/wire.ts";
import { CHAT_BODY_KEY, CHAT_WIRE_KEY, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import type { SpelledSampling } from "#src/plan/sampling.ts";
import type { transportFactsOf } from "./model.ts";
import { OLLAMA_THINK_KEY } from "./ollama-native.ts";

export type OpenRouterSpelling = Extract<ChatCompletionsReasoningSpelling, { readonly channel: "openrouter-block" }>;
type CompatibleSpelling = Extract<ChatCompletionsReasoningSpelling, { readonly channel: "effort-word" }>;

/** The turn's composed knobs and spellings, computed once per turn (never per attempt). */
export interface TurnKnobs<S extends ChatCompletionsReasoningSpelling = ChatCompletionsReasoningSpelling> {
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
export function plannedStrict(plan: StructuredPlan): boolean | undefined {
  return nativeFormatOf(plan)?.strict;
}

/** The detail level each image of the turn carries, on both apis: the request's, else the house default, and only on a
 *  model the capability says honours `detail`. */
export function imageDetailOf(req: OpenAiCompatChatRequest, generation: GenerationCapability): ImageDetail | undefined {
  return generation.image?.detail === true ? (req.attachmentQuality?.imageDetail ?? DEFAULT_ATTACHMENT_QUALITY.imageDetail) : undefined;
}

export interface TurnShape {
  readonly options: Omit<LanguageModelV4CallOptions, "prompt" | "abortSignal">;
  readonly extraBody: Record<string, unknown>;
  readonly templateOff?: boolean | undefined;
}

// The openai-compatible transport: the planned effort word and budget field; verbosity rides the SDK's
// `textVerbosity` option; the unmodelled sampler knobs ride `providerOptions[name]` under the row's own spelling,
// which the SDK spreads into the body.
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

// The cache-control body keys the plan resolved, written over the shape's own body for the dialects whose SDK has no
// typed option for them.
function withPrefixBody<S extends TurnShape>(shape: S, body: Record<string, unknown>): S {
  return { ...shape, extraBody: { ...shape.extraBody, ...body } };
}

// The `@ai-sdk/openai` chat route: the options that model types ride `providerOptions.openai`. The prompt-cache controls
// are the typed fields the plan resolved (`implicit`), where the compatible shape writes them as raw body keys; the
// unmodelled sampler spellings the compatible package spreads into the body have no option here, so they ride the raw
// body. `systemMessageMode: "system"` keeps the system row's role the compatible body sends: the SDK would otherwise
// send `developer` to the models its catalog calls reasoning models, and an id the catalog does not know resolves to
// nothing, which throws.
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
  return turn.parallelOff ? { [PARALLEL_TOOL_CALLS_FIELD]: false } : {};
}

// The router transport: the compatible package with the router's reasoning block, the managed context-compression
// plugin and its sticky session key, as body fields. Verbosity rides the body too: the router forwards an unmodelled
// field to the upstream. The user's own body merges last and wins every key it states, so a computed field it owns is
// not written at all.
function openRouterShape(req: OpenAiCompatChatRequest, turn: TurnKnobs<OpenRouterSpelling>, key: string, includeReasoning: boolean): TurnShape {
  const { connection } = req;
  const { knobs, sampling } = turn;
  const strict = plannedStrict(turn.plan);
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
      // The reasoning block stays outside the SDK's options: it sends `max`, which no typed effort set holds (`openRouterBlock`).
      ...(includeReasoning && turn.reasoning.block !== undefined ? { reasoning: { ...turn.reasoning.block } } : {}),
      ...(turn.automaticCache === null ? {} : { [CHAT_WIRE_KEY.cacheControl]: { ...turn.automaticCache.directive } }),
      ...(knobs.verbosity !== undefined ? { verbosity: knobs.verbosity } : {}),
      ...upstreamRoutingBody(connection, req.chatId),
      ...contextCompressionBody(connection, knobs),
      ...parallelToolCallsBody(turn),
    },
  };
}

/** The effort the LAST attempt's options carried, read off the shape (never recomputed from the knobs):
 *  the router block — the body's `reasoning.effort` (`"none"` when off; a budget or the mandatory
 *  replay carries no effort word ⇒ `null`); openai-compatible — the V4 `reasoning` word when the row spells
 *  `reasoning_effort`, `none` where the template kwarg alone spelled thinking off, else nothing was sent ⇒ `null`. A
 *  native route records what its own body carried: Ollama's `think` as sent, where `false` is off and `true` is on at
 *  no level. That is what was asked, not what ran. */
export function appliedEffortOf(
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

/** The turn's shape, with the logprob ask every dialect writes into the raw body (`packages/inference/src/backends/wire/logprobs.ts`). */
export function chatShapeOf(args: Parameters<typeof dialectShapeOf>[0]): TurnShape {
  const shape = dialectShapeOf(args);
  return { ...shape, extraBody: { ...shape.extraBody, ...chatLogprobsBody(args.turn.knobs.logprobs) } };
}

// The planner chose the spelling, the route's transport chooses the SDK that writes it.
function dialectShapeOf(args: {
  readonly req: OpenAiCompatChatRequest;
  readonly turn: TurnKnobs;
  readonly spelling: ChatCompletionsReasoningSpelling;
  readonly transport: ReturnType<typeof transportFactsOf>;
  readonly prefix: ReturnType<typeof prefixOptions>;
  readonly key: string;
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

export function prefixOptions(
  policy: CachePolicy,
  generation: GenerationCapability,
  chatId: OpenAiCompatChatRequest["chatId"],
): { readonly splitSystem: boolean; readonly body: Record<string, unknown>; readonly implicit: ChatPromptCacheFields } {
  const implicit = implicitPromptCacheFields(policy, generation, chatId, "chat-completions");
  const common = {
    ...(implicit.retention === null ? {} : { [CHAT_WIRE_KEY.promptCacheRetention]: implicit.retention }),
    ...(implicit.key === null ? {} : { [CHAT_WIRE_KEY.promptCacheKey]: implicit.key }),
  };
  // A marker plan splits the system prompt so its static part can carry its own marker.
  const splitSystem = policy.prefix.action === "markers";
  return implicit.breakpoint === null
    ? { splitSystem, body: common, implicit }
    : { splitSystem, body: { ...common, [CHAT_WIRE_KEY.promptCacheOptions]: implicit.breakpoint }, implicit };
}
