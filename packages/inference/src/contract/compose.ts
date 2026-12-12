// The axis-composition types: the reasoning spelling a backend emits, the conflict row shape, and the planned turn
// shape. Only `plan/` builds these.
//
// The closed axis tuple and each axis's trait vocabulary live in `@orb/contracts/inference` (`compose-axes.ts`), because
// the client renders an axis's answer. A spelling is keyed by the route's reasoning channel; each api's body holds the
// channels `ReasoningSpellingOf` names, so a backend reads only spellings its body has a field for.

import type { AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
import type { LanguageModelV4ToolChoice } from "@ai-sdk/provider";
import type { EffortLevel as AgentSdkEffortLevel } from "@anthropic-ai/claude-agent-sdk";
import type {
  AxisCarriage,
  AxisRefusalCode,
  AxisTraits,
  CachePolicy,
  CandidateTag,
  ChatApi,
  ClaudeDisplayMode,
  ComposeAxis,
  ConflictRowId,
  EffortLevel,
  ReasoningDisplayMode,
  ReasoningItemOrigin,
  RouteOrigin,
  ToolTrait,
  WireSchemaViolation,
} from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import { everyMember } from "@orb/kit/guards";
import type { ChatTool } from "./chat.ts";
import type { ResolvedChatKnobs, ResolvedReasoning } from "./resolve.ts";
import type { SamplingPlan } from "./sampling.ts";
import type { ScrubbedWarning } from "./scrubbed.ts";
import type { StructuredPlan } from "./structured.ts";

// ── reasoning spellings, one arm per reasoning channel ─────────────────────────────────────────────────────────────

/** A reasoning word on the OpenAI-shaped wires: an effort level or the explicit off. */
export type ReasoningWord = EffortLevel | "none";
/** The word that turns reasoning off. */
export const EFFORT_OFF = "none" satisfies ReasoningWord;

/** OpenRouter's `reasoning` block key for a token budget. */
export const OPENROUTER_BUDGET_KEY = "max_tokens";

/** OpenRouter's nested `reasoning` block: an effort word, a budget, or `enabled` alone, which runs the model's own default
 *  effort. `exclude` asks the router to return no reasoning text; it may stand alone beside an unset effort. */
export type OpenRouterReasoningBlock =
  | (({ readonly effort: ReasoningWord } | { readonly [OPENROUTER_BUDGET_KEY]: number } | { readonly enabled: true }) & { readonly exclude?: true })
  | { readonly exclude: true };

/** What Ollama's native `think` is spelled from when the outbound body carries a word this turn planned (`leveled`)
 *  or carries none (`bare`). A word the user's own body set is translated as written and reads neither. */
export interface NativeThinkPlan {
  readonly bare: true | undefined;
  readonly leveled: { readonly value: EffortLevel | true; readonly warning?: ScrubbedWarning | undefined };
}

/** The `openrouter-block` channel: OpenRouter's nested `reasoning` block. */
interface OpenRouterBlockSpelling {
  readonly channel: "openrouter-block";
  /** The block the first attempt sends; `undefined` sends none, so the model runs at its own default. */
  readonly block: OpenRouterReasoningBlock | undefined;
  /** Present where a mandatory-reasoning endpoint may refuse this turn's off: the one replay drops the block and the
   *  turn carries this warning. */
  readonly replay: { readonly warning: ScrubbedWarning } | undefined;
}

/** The `effort-word` channel: the effort word, the route's budget field and the template switches of an OpenAI-shaped
 *  body, on `/chat/completions` and `/responses` alike. */
export interface EffortWordSpelling {
  readonly channel: "effort-word";
  readonly word: ReasoningWord | undefined;
  /** The row's own budget field and value; empty where none rides. */
  readonly budgetBody: Readonly<Record<string, number>>;
  /** The template kwarg alone spells this turn's thinking off; the applied-effort read-back records `none`. */
  readonly templateOff: boolean;
  /** The keys this turn writes into `chat_template_kwargs`, by their wire names: only on a row whose switch is the
   *  template kwarg, and never a key the user's own body decides. Empty writes nothing. */
  readonly templateKwargs: TemplateKwargs;
  /** The row's reasoning-budget field this turn sends at 0, because the template must not think; `undefined` sends
   *  none. */
  readonly budgetOff: string | undefined;
  /** Ollama's native `think`, on a row whose `features.nativeChat` is `ollama`. */
  readonly nativeThink: NativeThinkPlan | undefined;
}

/** `/chat/completions`: OpenRouter's nested block, or the effort word and template switches. */
export type ChatCompletionsReasoningSpelling = OpenRouterBlockSpelling | EffortWordSpelling;

/** `/responses`: the effort word, the route's budget field and its template switches. */
export type ResponsesReasoningSpelling = EffortWordSpelling;

/** The Messages API `thinking` block as the SDK's `providerOptions.anthropic.thinking` spells it. */
export type AnthropicThinking =
  | { readonly type: "disabled" }
  | { readonly type: "between_tools" }
  | { readonly type: "enabled"; readonly budgetTokens?: number | undefined }
  | {
      readonly type: "adaptive";
      readonly display?: ReasoningDisplayMode | undefined;
      readonly blockBinding?: { readonly prefixMismatchBehavior: "drop_block" } | undefined;
    };

/** The `chat_template_kwargs` key a compatible server's template reads as its thinking switch. */
export const ENABLE_THINKING_KWARG = "enable_thinking";
/** The `chat_template_kwargs` key a template reads to keep or drop the prior turns' reasoning. */
export const PRESERVE_REASONING_KWARG = "preserve_reasoning";
// The `chat_template_kwargs` keys a turn writes, by their wire names.
type TemplateKwargs = Readonly<Partial<Record<typeof ENABLE_THINKING_KWARG | typeof PRESERVE_REASONING_KWARG, boolean>>>;

// An effort word both the Messages provider's options and the Agent SDK spell, so a level either SDK adds or drops fails
// `tsc` at the tuple below.
type SdkEffortWord = NonNullable<AnthropicLanguageModelOptions["effort"]> & AgentSdkEffortLevel;

/** The effort words the Anthropic SDKs spell. */
export const ANTHROPIC_EFFORTS = everyMember<SdkEffortWord>()(["low", "medium", "high", "xhigh", "max"]);
export type AnthropicEffort = (typeof ANTHROPIC_EFFORTS)[number];

interface AnthropicReasoningSpelling {
  readonly channel: "anthropic-thinking";
  readonly thinking: AnthropicThinking;
  readonly effort: AnthropicEffort | undefined;
}

/** The thinking levels `@ai-sdk/google` takes. */
export type GoogleThinkingLevel = NonNullable<NonNullable<GoogleLanguageModelOptions["thinkingConfig"]>["thinkingLevel"]>;

/** Each effort word as the Google level a model whose row lists its levels is sent: `max` has no Google word and sends
 *  `xhigh`. The planner drops a level the row does not list before this table is read. */
export const GOOGLE_THINKING_LEVEL = {
  minimal: "minimal",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "xhigh",
} as const satisfies Readonly<Record<EffortLevel, GoogleThinkingLevel>>;

/** Each effort word as the level a model whose row lists no levels is sent: the nearest of `low`, `medium` and `high`,
 *  the levels every Gemini model that takes `thinkingLevel` serves. Which levels a generation refuses beyond them is
 *  its own row's fact in `packages/inference/src/capability/sources/curated/google.ts`. */
export const GOOGLE_UNLISTED_THINKING_LEVEL = {
  minimal: "low",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "high",
  max: "high",
} as const satisfies Readonly<Record<EffortLevel, GoogleThinkingLevel>>;

// Google's `thinkingConfig`.
type GoogleThinkingConfig =
  | { readonly thinkingBudget: 0 }
  | { readonly includeThoughts: boolean; readonly thinkingBudget: number }
  | { readonly includeThoughts: boolean; readonly thinkingLevel?: GoogleThinkingLevel | undefined };

export interface GoogleReasoningSpelling {
  readonly channel: "google-thinking-config";
  readonly thinkingConfig: GoogleThinkingConfig | undefined;
}

/** The Agent SDK's `thinking` option. */
export type AgentSdkThinking =
  | { readonly type: "disabled" }
  | { readonly type: "adaptive"; readonly display?: ClaudeDisplayMode }
  | { readonly type: "enabled"; readonly budgetTokens?: number; readonly display?: ClaudeDisplayMode };

export interface AgentSdkReasoningSpelling {
  readonly channel: "agent-sdk-thinking";
  readonly thinking: AgentSdkThinking;
  readonly effort: AnthropicEffort | undefined;
  /** The runtime override that keeps thinking on; `undefined` leaves the runtime's default. */
  readonly disableThinking: false | undefined;
}

/** Every reasoning channel's spelling, discriminated by `channel`. */
export type ReasoningSpelling = OpenRouterBlockSpelling | EffortWordSpelling | AnthropicReasoningSpelling | GoogleReasoningSpelling | AgentSdkReasoningSpelling;

/** The spelling each chat api's request body has a field for. A channel outside an api's arm is a route whose data names
 *  a field that api's body cannot hold. */
export interface ReasoningSpellingOf {
  readonly "chat-completions": ChatCompletionsReasoningSpelling;
  readonly responses: ResponsesReasoningSpelling;
  readonly "anthropic-messages": AnthropicReasoningSpelling;
  readonly "google-generative-ai": GoogleReasoningSpelling;
  readonly "agent-sdk": AgentSdkReasoningSpelling;
}

// The reasoning channels each api's body carries: the runtime half of `ReasoningSpellingOf`. Total over `ChatApi`,
// so a new api fails `tsc` until it has an entry. It is the body's own vocabulary, the same for every server on the api,
// so it holds no route fact.
const CHANNELS_OF_API = {
  "chat-completions": ["openrouter-block", "effort-word"],
  responses: ["effort-word"],
  "anthropic-messages": ["anthropic-thinking"],
  "google-generative-ai": ["google-thinking-config"],
  "agent-sdk": ["agent-sdk-thinking"],
} as const satisfies { readonly [A in ChatApi]: readonly ReasoningSpellingOf[A]["channel"][] };

/** Does the api's body carry this spelling? A route's stated channel its api cannot hold fails here, and the reasoning
 *  planner refuses the turn by name. */
export function spellingRidesApi<A extends ChatApi>(api: A, spelling: ReasoningSpelling): spelling is ReasoningSpellingOf[A] {
  const carried: readonly ReasoningSpelling["channel"][] = CHANNELS_OF_API[api];
  return carried.includes(spelling.channel);
}

/** One reasoning candidate: the decision and the api's spelling of it. */
export interface ReasoningOption<A extends ChatApi> {
  readonly resolved: ResolvedReasoning;
  readonly spelling: ReasoningSpellingOf[A];
}

// ── turns ──────────────────────────────────────────────────────────────────────────────────────────────────────

// The continuation stamp the OpenAI-shaped body carries for a trailing assistant row.
type PrefillStamp =
  | { readonly kind: "none" }
  | { readonly kind: "continue-final-message" }
  /** DeepSeek's `prefix: true` on the trailing row, with the authored chain of thought as its `reasoning_content`. */
  | { readonly kind: "prefix-flag"; readonly seed: string | undefined };

export interface TurnOption {
  readonly stamp: PrefillStamp;
}

/** What the turns planner chose for the provider-owned items: the backend sends what this says and decides none of it. */
export interface ItemReplayPlan {
  /** Ask the vendor to return this turn's reasoning items encrypted. */
  readonly requestEncryptedReasoning: boolean;
  /** The origin, connection included, whose encrypted reasoning items ride back; every other item, and every item when
   *  `null`, is stripped from the prompt, and the planner's warning names the drop. */
  readonly encryptedReasoning: ReasoningItemOrigin | null;
  /** The origin whose provider-executed tool calls and results ride back verbatim; the rest are stripped and named. */
  readonly providerItems: RouteOrigin | null;
}

/** The history fields an item-replay drop names, in the `history.<field>` form of the request witness. */
export const REPLAY_DROP_FIELD = {
  encryptedReasoning: "history.encryptedReasoning",
  providerExecuted: "history.providerExecuted",
} as const;

/** What the OpenAI-shaped body is told by the planned turn. A non-chat call (an embed, an image, a diagnostic) states
 *  nothing. */
export interface PlannedChatBody {
  readonly stamp: PrefillStamp;
  readonly templateKwargs: TemplateKwargs;
  readonly budgetOff: string | undefined;
  readonly nativeThink: NativeThinkPlan | undefined;
}

// ── tools ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The caller's tools as they ride and the tool choice they ride under, both as `plan/tools.ts` chose them: no tools
 *  where none ride, and `auto` where a forced choice gave way or the caller stated none. */
export interface ToolsOption {
  readonly tools: readonly ChatTool[] | undefined;
  readonly choice: LanguageModelV4ToolChoice | undefined;
  /** The tools are terminal declarations: the turn states its result through them. */
  readonly terminal: boolean;
  /** One tool call at a time: the caller asked for it and the wire carries it. */
  readonly parallelOff: boolean;
}

// ── a candidate and a proposal ───────────────────────────────────────────────────────────────────────────────

export interface Candidate<Option, Trait> {
  readonly tag: CandidateTag;
  readonly option: Option;
  readonly trait: Trait;
  /** What this candidate's spelling raised; only the chosen candidate's warnings reach the turn. */
  readonly warnings: readonly ScrubbedWarning[];
}

/** A planner's candidates: the demanded one first, then its fallbacks in preference order. */
export type Candidates<Option, Trait> = readonly [
  Candidate<Option, Trait> & { readonly tag: "demanded" },
  ...(Candidate<Option, Trait> & { readonly tag: "fallback" })[],
];

/** A planner's answer: its candidates, or every named reason the route can carry none. */
export type Proposal<Option, Trait> =
  | { readonly ok: true; readonly candidates: Candidates<Option, Trait> }
  | { readonly ok: false; readonly reasons: readonly [string, ...string[]] };

/** The tools planner's answer: a forced choice that names no tool to call is refused here; a route that cannot carry
 *  the caller's tools is the `tools-uncarried` rows' business in `plan/compose.ts`. */
export type ToolsProposal = Proposal<ToolsOption, ToolTrait>;

// ── conflict rows ──────────────────────────────────────────────────────────────────────────────────────────────

// A route fact a row reads beside its traits; a `Record` of predicates in `plan/compose.ts` answers each from the
// route's folded features and the model's capability, never from the wire.
const ROUTE_FACTS = [
  "any-route",
  "prefill-refused-with-tools",
  "prefill-suppresses-thinking",
  "requires-reasoning-off",
  "tools-uncarried",
  "forced-tool-refused-by-manual-thinking",
  "forced-tool-needs-reasoning-off",
  "native-format-refused-by-prefill",
  "prefill-refused-while-thinking",
  "forced-choice-refused-beside-native-format",
] as const;
export type RouteFact = (typeof ROUTE_FACTS)[number];

type NoVehicleCause = Extract<WireSchemaViolation, { kind: "no-vehicle" }>["cause"];

/** One illegal combination, as data: the traits per axis it covers, the route fact it holds on, the axes allowed to give
 *  way, and the warning code a turn is told when one does. A row that yields nothing names no warning: the turn is
 *  refused. */
export type ConflictRowBody = {
  readonly fact: RouteFact;
  /** Per axis, the traits the row covers, or `null` where it covers every trait. */
  readonly when: { readonly [A in ComposeAxis]: readonly AxisTraits[A][] | null };
  /** Why the two cannot ride together; the refusal and the fallback warning both say it. */
  readonly reason: string;
  /** The structured violation a refusal from this row carries, where the client maps one. */
  readonly cause?: NoVehicleCause | undefined;
} & (
  | { readonly yields: readonly []; readonly warning?: never }
  | { readonly yields: readonly [ComposeAxis, ...ComposeAxis[]]; readonly warning: FallbackWarningCode }
);

/** A {@link ConflictRowBody} under its id. */
export type ConflictRow = ConflictRowBody & { readonly id: ConflictRowId };

// The warning codes a fallback is told under: plain codes, whose payload is the message and the turn's
// `ComposedTurn.fallbacks`.
const FALLBACK_WARNING_CODES = [
  WARNING_CODE.sdkUnsupportedTool,
  WARNING_CODE.prefillSuppressedByTools,
  WARNING_CODE.prefillContinuationLost,
  WARNING_CODE.reasoningDroppedForPrefill,
  WARNING_CODE.toolChoiceDowngraded,
  WARNING_CODE.sdkCompatibility,
] as const;
export type FallbackWarningCode = (typeof FALLBACK_WARNING_CODES)[number];

/** One axis that gave way: what it was asked, what it ran, and the row that required it. */
export interface Fallback {
  readonly axis: ComposeAxis;
  readonly row: ConflictRowId;
  readonly warning: FallbackWarningCode;
  /** The trait the demanded candidate materialized to, and the one the turn runs. */
  readonly demanded: AxisTraits[ComposeAxis];
  readonly chosen: AxisTraits[ComposeAxis];
}

// ── the composed turn ──────────────────────────────────────────────────────────────────────────────────────────

/** The chosen combination: each axis's trait and whether it is the demanded candidate. */
export type ChosenAxes = { readonly [A in ComposeAxis]: { readonly tag: CandidateTag; readonly trait: AxisTraits[A] } };

export interface ComposedTurn<A extends ChatApi> {
  readonly ok: true;
  readonly knobs: ResolvedChatKnobs;
  readonly reasoning: ReasoningOption<A>;
  readonly structured: StructuredPlan;
  /** The caller's tools as the tools planner chose to send them. */
  readonly tools: ToolsOption;
  readonly turns: TurnOption;
  /** The provider-owned items the turn sends back and asks for (`plan/turns.ts`). */
  readonly itemReplay: ItemReplayPlan;
  readonly cache: CachePolicy;
  /** Where each sampler rides; the backend spells it with `spellSampling` once the turn's values are final. */
  readonly sampling: SamplingPlan;
  readonly chosen: ChosenAxes;
  readonly fallbacks: readonly Fallback[];
  /** Every warning the chosen combination raised: the knob funnel's, the cache policy's, the chosen candidates', the
   *  structured downgrades and one per fallback, naming the row that required it. */
  readonly warnings: readonly ScrubbedWarning[];
}

/** A collision compose could not resolve: the row and the axes it names. */
export interface Collision {
  readonly row: ConflictRowId;
  readonly axes: readonly ComposeAxis[];
  readonly reason: string;
}

export interface ComposeRefusal {
  readonly ok: false;
  /** The axes a planner refused outright, each with its named reasons. */
  readonly refused: readonly { readonly axis: ComposeAxis; readonly reasons: readonly string[] }[];
  /** The rows the demanded combination hit that no permitted fallback avoids. */
  readonly collisions: readonly Collision[];
  /** The structured violations the demanded combination raised, and each collision's own cause. */
  readonly violations: readonly WireSchemaViolation[];
}

// ── the preset screen's per-axis report ───────────────────────────────────────────────────────────────────────────

/** One axis of a preset on a route: the wire's {@link AxisCarriage}, with the planner's own reasons beside a refusal's
 *  codes for the operator's log. */
export type AxisReport<A extends ComposeAxis> =
  | Extract<AxisCarriage<A>, { readonly status: "carried" | "blocked" }>
  | { readonly status: "refused"; readonly codes: readonly AxisRefusalCode[]; readonly reasons: readonly string[] };

/** What a preset does on one route, axis by axis: the preset screen's read of the composed plan, so the screen shows what
 *  a turn will send without composing one itself. `samplingPlan` is the composed sampling plan, so a reader can ask whether
 *  any sampler would ride; `null` where the turn did not compose. `warnings` are the composed turn's own, except the cache
 *  policy's, which the preset screen reads from its own cache resolve. */
export type PresetAxesReport = { readonly [A in ComposeAxis]: AxisReport<A> } & {
  readonly samplingPlan: SamplingPlan | null;
  readonly warnings: readonly ScrubbedWarning[];
};

/** A refused axis on the route a preset's turn is addressed by, with the planner's reasons, for the operator's log. */
export interface AxisRefusalNote {
  readonly axis: ComposeAxis;
  readonly codes: readonly AxisRefusalCode[];
  readonly reasons: readonly string[];
}
