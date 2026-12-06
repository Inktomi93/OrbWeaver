// The axis-composition types: the closed axis tuple compose enumerates, the trait vocabulary a conflict row matches,
// the reasoning spelling a backend emits, and the planned turn shape. Only `plan/` builds these. A spelling is keyed by
// the route's reasoning channel; each api's body holds the channels `ReasoningSpellingOf` names, so a backend reads only
// spellings its body has a field for.

import type { GoogleLanguageModelOptions } from "@ai-sdk/google";
import type { LanguageModelV4ToolChoice } from "@ai-sdk/provider";
import type {
  CachePolicy,
  ChatApi,
  ConflictRowId,
  EffortLevel,
  ReasoningDisplayMode,
  ResolvedWarning,
  SamplerKnob,
  WireSchemaViolation,
} from "@orb/contracts/inference";
import { CONFLICT_ROW_IDS, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatTool } from "./chat.ts";
import type { ResolvedChatKnobs, ResolvedReasoning } from "./resolve.ts";
import type { SamplingPlan } from "./sampling.ts";
import type { StructuredPlan } from "./structured.ts";

/** The axes compose combines. The order is the fixed priority list: where two legal combinations differ, the one that
 *  keeps the earlier axis at its demanded candidate wins. */
export const COMPOSE_AXES = ["turns", "reasoning", "structured", "tools", "sampling", "cache"] as const;
export type ComposeAxis = (typeof COMPOSE_AXES)[number];

/** How a turn's trailing assistant row rides: no trailing row, one of the two stamped continuations, a wire that
 *  continues the row natively, the row sent as a plain message the model may or may not continue, or the continuation
 *  as asked on a route that cannot carry it (the `continue-uncarried` row gives that up). */
const TURN_TRAITS = ["closed", "continue-final-message", "prefix-flag", "native-prefill", "plain-trailing-row", "continue-uncarried"] as const;
export type TurnTrait = (typeof TURN_TRAITS)[number];

/** What the wire is told about thinking: nothing, an explicit off, on, or on with a manual token budget. */
const REASONING_TRAITS = ["unsent", "off", "on", "manual-budget"] as const;
export type ReasoningTrait = (typeof REASONING_TRAITS)[number];

/** Which carrier the materialized structured plan uses for its payload; `none` for a turn with no payload. */
const STRUCTURED_TRAITS = ["none", "native", "forced-tool", "offered-tool"] as const;
export type StructuredTrait = (typeof STRUCTURED_TRAITS)[number];

/** The caller's tools: none, offered under a non-forcing choice, terminal declarations the turn states its result
 *  through, or offered under a forced choice. A route that cannot carry the tools withdraws an offered set and refuses
 *  the other two, because the turn cannot do without them. */
const TOOL_TRAITS = ["absent", "offered", "required", "forced"] as const;
export type ToolTrait = (typeof TOOL_TRAITS)[number];

/** Whether the resolved sampling states any knob. */
const SAMPLING_TRAITS = ["stock", "stated"] as const;
export type SamplingTrait = (typeof SAMPLING_TRAITS)[number];

/** The resolved prompt-cache action. */
export type CacheTrait = CachePolicy["prefix"]["action"];

/** One trait per axis. A row's match and a combination's description are both keyed by this map. */
export interface AxisTraits {
  readonly turns: TurnTrait;
  readonly reasoning: ReasoningTrait;
  readonly structured: StructuredTrait;
  readonly tools: ToolTrait;
  readonly sampling: SamplingTrait;
  readonly cache: CacheTrait;
}

/** Whether a candidate is what the ask demanded or a fallback a conflict row may justify. */
export type CandidateTag = "demanded" | "fallback";

// ── reasoning spellings, one arm per reasoning channel ─────────────────────────────────────────────────────────────

/** A reasoning word on the OpenAI-shaped wires: an effort level or the explicit off. */
export type ReasoningWord = EffortLevel | "none";
/** The word that turns reasoning off. */
export const EFFORT_OFF = "none" satisfies ReasoningWord;

/** OpenRouter's `reasoning` block key for a token budget. */
export const OPENROUTER_BUDGET_KEY = "max_tokens";

/** OpenRouter's nested `reasoning` block. */
/** OpenRouter's `reasoning` block: an effort word, a budget, or `enabled` alone, which runs the model's own default
 *  effort. */
export type OpenRouterReasoningBlock = { readonly effort: ReasoningWord } | { readonly [OPENROUTER_BUDGET_KEY]: number } | { readonly enabled: true };

/** What Ollama's native `think` is spelled from when the outbound body carries a word this turn planned (`leveled`)
 *  or carries none (`bare`). A word the user's own body set is translated as written and reads neither. */
export interface NativeThinkPlan {
  readonly bare: true | undefined;
  readonly leveled: { readonly value: EffortLevel | true; readonly warning?: ResolvedWarning | undefined };
}

/** The `openrouter-block` channel: OpenRouter's nested `reasoning` block. */
export interface OpenRouterBlockSpelling {
  readonly channel: "openrouter-block";
  /** The block the first attempt sends; `undefined` sends none, so the model runs at its own default. */
  readonly block: OpenRouterReasoningBlock | undefined;
  /** Present where a mandatory-reasoning endpoint may refuse this turn's off: the one replay drops the block and the
   *  turn carries this warning. */
  readonly replay: { readonly warning: ResolvedWarning } | undefined;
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
  /** What the template's thinking switch is told; `undefined` leaves the server's default. */
  readonly templateThinking: boolean | undefined;
  /** The keys this turn writes into `chat_template_kwargs`, by their wire names: only on a row whose switch is the
   *  template kwarg, and never a key the user's own body decides. Empty writes nothing. */
  readonly templateKwargs: Readonly<Record<string, boolean>>;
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

/** The effort words the Anthropic SDK spells. */
export const ANTHROPIC_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type AnthropicEffort = (typeof ANTHROPIC_EFFORTS)[number];

interface AnthropicReasoningSpelling {
  readonly channel: "anthropic-thinking";
  readonly thinking: AnthropicThinking;
  readonly effort: AnthropicEffort | undefined;
}

/** The thinking levels `@ai-sdk/google` takes. */
export type GoogleThinkingLevel = NonNullable<NonNullable<GoogleLanguageModelOptions["thinkingConfig"]>["thinkingLevel"]>;

/** Each effort word as the Google level it sends: the words above `high` send `high`. */
export const GOOGLE_THINKING_LEVEL = {
  minimal: "minimal",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "high",
  max: "high",
} as const satisfies Readonly<Record<EffortLevel, GoogleThinkingLevel>>;

/** Google's `thinkingConfig`. */
type GoogleThinkingConfig =
  | { readonly thinkingBudget: 0 }
  | { readonly includeThoughts: true; readonly thinkingBudget: number }
  | { readonly includeThoughts: true; readonly thinkingLevel?: GoogleThinkingLevel | undefined };

export interface GoogleReasoningSpelling {
  readonly channel: "google-thinking-config";
  readonly thinkingConfig: GoogleThinkingConfig | undefined;
}

/** The Agent SDK's `thinking` option. */
export type AgentSdkThinking =
  | { readonly type: "disabled" }
  | { readonly type: "adaptive"; readonly display?: "summarized" | "omitted" }
  | { readonly type: "enabled"; readonly budgetTokens?: number; readonly display?: "summarized" | "omitted" };

export interface AgentSdkReasoningSpelling {
  readonly channel: "agent-sdk-thinking";
  readonly thinking: AgentSdkThinking;
  readonly effort: AnthropicEffort | undefined;
  /** The runtime override that keeps thinking on; `undefined` leaves the runtime's default. */
  readonly disableThinking: false | undefined;
}

/** Every reasoning channel's spelling, discriminated by `channel`. */
export type ReasoningSpelling = OpenRouterBlockSpelling | EffortWordSpelling | AnthropicReasoningSpelling | GoogleReasoningSpelling | AgentSdkReasoningSpelling;

/** The spelling each chat api's request body has a field for. Total over `ChatApi`, so a new api fails `tsc` until it
 *  has an arm; a channel outside an api's arm is a route whose data names a field that api's body cannot hold. */
export interface ReasoningSpellingOf {
  readonly "chat-completions": ChatCompletionsReasoningSpelling;
  readonly responses: ResponsesReasoningSpelling;
  readonly "anthropic-messages": AnthropicReasoningSpelling;
  readonly "google-generative-ai": GoogleReasoningSpelling;
  readonly "agent-sdk": AgentSdkReasoningSpelling;
}

/** The reasoning channels each api's body carries: the runtime half of {@link ReasoningSpellingOf}. It is the body's
 *  own vocabulary, the same for every server on the api, so it holds no route fact. */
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

/** The continuation stamp the OpenAI-shaped body carries for a trailing assistant row. */
type PrefillStamp =
  | { readonly kind: "none" }
  | { readonly kind: "continue-final-message" }
  /** DeepSeek's `prefix: true` on the trailing row, with the authored chain of thought as its `reasoning_content`. */
  | { readonly kind: "prefix-flag"; readonly seed: string | undefined };

export interface TurnOption {
  readonly stamp: PrefillStamp;
}

/** What the OpenAI-shaped body is told by the planned turn. A non-chat call (an embed, an image, a diagnostic) states
 *  nothing. */
export interface PlannedChatBody {
  readonly stamp: PrefillStamp;
  readonly templateKwargs: Readonly<Record<string, boolean>>;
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
  readonly warnings: readonly ResolvedWarning[];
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

/** A route fact a row reads beside its traits; a `Record` of predicates in `plan/compose.ts` answers each from the
 *  route's folded features and the model's capability, never from the wire. */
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
] as const;
export type RouteFact = (typeof ROUTE_FACTS)[number];

type NoVehicleCause = Extract<WireSchemaViolation, { kind: "no-vehicle" }>["cause"];

/** One illegal combination, as data: the traits per axis it covers, the route fact it holds on, the axes allowed to give
 *  way, and the warning code a turn is told when one does. A row that yields nothing names no warning: the turn is
 *  refused. */
export type ConflictRowBody = {
  readonly fact: RouteFact;
  readonly when: { readonly [A in ComposeAxis]?: readonly AxisTraits[A][] };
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

/** The warning codes a fallback is told under: plain codes, whose payload is the message and the turn's
 *  {@link ComposedTurn.fallbacks}. */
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
  readonly cache: CachePolicy;
  /** Where each sampler rides; the backend spells it with `spellSampling` once the turn's values are final. */
  readonly sampling: SamplingPlan;
  readonly chosen: ChosenAxes;
  readonly fallbacks: readonly Fallback[];
  /** Every warning the chosen combination raised: the knob funnel's, the cache policy's, the chosen candidates', the
   *  structured downgrades and one per fallback, naming the row that required it. */
  readonly warnings: readonly ResolvedWarning[];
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

/** Why an axis does not carry a preset's ask on a route: a conflict row the ask collided on, a planner that refused the
 *  axis outright, or a route with no chat api at all. */
export const AXIS_REFUSAL_CODES = [...CONFLICT_ROW_IDS, "planner-refused", "no-chat-api"] as const;
export type AxisRefusalCode = (typeof AXIS_REFUSAL_CODES)[number];

/** One axis of a preset on a route: `carried` with the candidate it took and the trait the wire is told; `refused`
 *  with the codes and reasons that name the cause; `blocked` where the turn did not compose for another axis's cause. */
export type AxisReport<A extends ComposeAxis> =
  | { readonly status: "carried"; readonly tag: CandidateTag; readonly trait: AxisTraits[A] }
  | { readonly status: "refused"; readonly codes: readonly AxisRefusalCode[]; readonly reasons: readonly string[] }
  | { readonly status: "blocked" };

/** Where one stated sampler rides, or why it is dropped. */
export type KnobCarriage =
  | { readonly knob: SamplerKnob; readonly rides: "option" | "body" | "envelope" }
  | { readonly knob: SamplerKnob; readonly dropped: string };

/** What a preset does on one route, axis by axis, and where each sampler rides: the preset screen's read of the composed
 *  plan, so the screen shows what a turn will send without composing one itself. `warnings` are the composed turn's,
 *  each fallback's named row among them. */
export type PresetAxesReport = { readonly [A in ComposeAxis]: AxisReport<A> } & {
  readonly samplers: readonly KnobCarriage[];
  readonly warnings: readonly ResolvedWarning[];
};
