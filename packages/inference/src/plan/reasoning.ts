// The reasoning planner: the one home for what a turn's thinking resolves to and how each route spells it. The policy
// half (the effort default, the posture's intent, the mandatory clamp, the budget fit, the carry resolution) reads
// only the folded capability. The spelling half is one speller per reasoning channel the route states
// (`features.reasoningChannel`) in a mapped table, so two servers on one api that name different channels each get their
// own spelling and a new channel fails `tsc` until it has one; a channel the api's body cannot hold is refused. A turn's
// candidates are the resolved reasoning the ask demanded and, where the route can turn thinking off per turn, an off
// fallback that only a conflict row in `compose.ts` may choose. Backends emit the chosen spelling and spell nothing of
// their own; `effortWordOf` reads back what they emitted.

import type { CandidateTag, ChatApi, EffortLevel, GenerationCapability, Range, ReasoningChannel, ReasoningTrait } from "@orb/contracts/inference";
import {
  EFFORT_LEVELS,
  EFFORT_SPELLING,
  maxOutputCoversThinking,
  REASONING_OFF_DEFAULT,
  reasoningReplayOf,
  THINKING_OFF_SPELLING,
  WARNING_CODE,
} from "@orb/contracts/inference";
import type { CarryReasoning, UserIntent } from "@orb/contracts/preset";
import { CARRY_REASONING_DEFAULT } from "@orb/contracts/preset";
import type { ScrubbedText, ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { NO_PROVIDER_SECRETS, quotedText, resolvedScrubSet } from "#src/contract/sanitize.ts";
import type { ChatPosture, OutputRoute } from "../contract/chat-posture.ts";
import { postureFactsOf } from "../contract/chat-posture.ts";
import type {
  AgentSdkReasoningSpelling,
  AgentSdkThinking,
  AnthropicEffort,
  AnthropicThinking,
  Candidate,
  EffortWordSpelling,
  GoogleReasoningSpelling,
  NativeThinkPlan,
  OpenRouterReasoningBlock,
  Proposal,
  ReasoningOption,
  ReasoningSpelling,
  ReasoningWord,
} from "../contract/compose.ts";
import {
  ANTHROPIC_EFFORTS,
  EFFORT_OFF,
  ENABLE_THINKING_KWARG,
  GOOGLE_THINKING_LEVEL,
  GOOGLE_UNLISTED_THINKING_LEVEL,
  OPENROUTER_BUDGET_KEY,
  PRESERVE_REASONING_KWARG,
  spellingRidesApi,
} from "../contract/compose.ts";
import { assertNever, ProviderError } from "../contract/errors.ts";
import type { ResolvedChatKnobs, ResolvedReasoning } from "../contract/resolve.ts";
import { ADAPTIVE_DEFAULT_EFFORT } from "../contract/resolve.ts";
import type { Resolved } from "../contract/resolved.ts";
import { CHAT_BODY_KEY } from "../contract/wire-vocabulary.ts";
import { NATIVE_CHAT_DEFS } from "./features.ts";
import { bindsThinkingToPrefix, reasoningOffModeOf, survivesPrefixEdit } from "./reads.ts";
import { droppedKnob } from "./sampling.ts";
import { userDecidesTemplateKwarg, userOwnedBodyKeys } from "./turns.ts";

const ADAPTIVE_BUDGET_WARNING = "reasoning budget ignored: adaptive model takes effort only (an explicit budget 400s the model)";
const EFFORT_BUDGET_WARNING = "reasoning budget ignored: this model reasons by EFFORT LEVEL and exposes no token-budget field — set the effort dial instead";
const CARRY_NEEDS_REASONING_WARNING = "carryReasoning ignored: reasoning is off for this turn, so there is no thinking to carry back";
const CARRY_UNSUPPORTED_WARNING = "carryReasoning ignored: this model does not accept its own prior thinking back (capability.reasoning.replay: none)";
const CARRY_PREFIX_WARNING =
  "carryReasoning conversation ran as tool-chain: this model binds thinking to its prefix and this route cannot keep a prefix edit from failing the turn (capability.reasoning.prefixEditSafe)";

export function clampRange(value: number, range: Range): number {
  return Math.min(Math.max(value, range.min), range.max);
}

// Effort-default precedence: explicit user > the house default for a model that supports
// adaptive thinking > the catalog-advertised default for any other model (OpenAI/Gemini reasoning on OpenRouter)
// > none. The house default keys on the adaptive capability alone, never on a model family, so it is the same on
// every route; the advertised default fills an off-by-default model only where the switch is on: effort and budget modes.
export function effectiveEffort(params: UserIntent, capability: GenerationCapability): UserIntent["effort"] {
  if (params.effort !== undefined) {
    return params.effort;
  }
  const r = capability.reasoning;
  if (r.mode === "adaptive") {
    return ADAPTIVE_DEFAULT_EFFORT;
  }
  // An effort- or budget-mode model that is off by default has no own default to run at, so a switch left on sends its
  // default effort (the house level where it advertises none), which a budget model turns into a budget: on is never a
  // wire that sends nothing or `disabled`.
  if (r.defaultEnabled === false && (r.mode === "effort" || r.mode === "budget") && r.mandatory !== true && r.effortLevels?.length !== 0) {
    return r.defaultEffort ?? ADAPTIVE_DEFAULT_EFFORT;
  }
  return r.defaultEnabled === false ? undefined : r.defaultEffort;
}

// The lowest-effort member of the model's list by the canonical `EFFORT_LEVELS` order (OR reports
// `supportedEfforts` HIGHEST-first, so array position ≠ severity).
function lowestEffort(levels: readonly EffortLevel[] | undefined, spelled?: readonly EffortLevel[]): EffortLevel {
  const listed = levels !== undefined && levels.length > 0 ? levels : EFFORT_LEVELS;
  const speakable = spelled === undefined ? listed : listed.filter((level) => spelled.includes(level));
  const pool = speakable.length > 0 ? speakable : listed;
  // `pool` is never empty: `listed` falls back to every level, and `speakable` falls back to `listed`.
  return pool.reduce((lowest, level) => (EFFORT_LEVELS.indexOf(level) < EFFORT_LEVELS.indexOf(lowest) ? level : lowest));
}

// An effort the turn states: the user's own. A default the model or the house supplies
// is not the user's, so a model or a route that cannot take it drops nothing the turn asked for, and says nothing.
function statesEffort(params: UserIntent): boolean {
  return params.effort !== undefined;
}

/** The warning for an effort the model's listed levels do not include. */
export function effortDroppedMessage(effort: EffortLevel, levels: readonly EffortLevel[]): string {
  const listed = levels.length === 0 ? "this model's thinking is on or off, at no level" : `model lists ${levels.join(", ")}`;
  return `effort "${effort}" ignored: ${listed}`;
}

/** The warning for an effort past the end of the model's listed levels, run at that end instead. */
export function effortClampedMessage(effort: EffortLevel, edge: EffortLevel, levels: readonly EffortLevel[]): string {
  return `effort "${effort}" sent as "${edge}": model lists ${levels.join(", ")}`;
}

function resolveEffort(effort: UserIntent["effort"], levels: readonly EffortLevel[] | undefined, warnings: ScrubbedWarning[]): EffortLevel | undefined {
  if (effort === undefined || effort === EFFORT_OFF) {
    return;
  }
  if (levels === undefined || levels.includes(effort)) {
    return effort;
  }
  const edge = edgeLevelFor(effort, levels);
  if (edge !== undefined) {
    warnings.push({
      code: WARNING_CODE.effortClamped,
      message: quotedText(effortClampedMessage(effort, edge, levels), NO_PROVIDER_SECRETS),
      appliedEffort: edge,
    });
    return edge;
  }
  warnings.push({ code: WARNING_CODE.effortDropped, message: quotedText(effortDroppedMessage(effort, levels), NO_PROVIDER_SECRETS) });
  return undefined;
}

// An effort past either end of the model's listed levels runs at that end: `max` on a model whose top is `xhigh` asks
// for the most thinking it has, which dropping the effort would turn into the model's default. A level inside the
// listed span that the model skips has no single nearest level, so it still drops.
function edgeLevelFor(effort: EffortLevel, levels: readonly EffortLevel[]): EffortLevel | undefined {
  if (levels.length === 0) {
    return undefined;
  }
  const ranks = levels.map((level) => EFFORT_LEVELS.indexOf(level));
  const asked = EFFORT_LEVELS.indexOf(effort);
  const top = Math.max(...ranks);
  const bottom = Math.min(...ranks);
  if (asked > top) {
    return EFFORT_LEVELS[top];
  }
  return asked < bottom ? EFFORT_LEVELS[bottom] : undefined;
}

// Anthropic's documented thinking minimum: the least budget an effort level derives and the least room a model that states
// no range is sized for. A range whose own minimum is near zero (gemini-2.5-flash takes 1) would otherwise derive a few
// dozen tokens for `low`, which thinks nothing.
const MIN_THINKING_BUDGET = 1024;

/** The budget an effort level asks for when the caller set none: a geometric step through the model's range by
 *  the level's place in `EFFORT_LEVELS`, so each level roughly doubles the one below and `max` is the range top.
 *  A linear step would still hand `low` a third of a 63k range; geometric keeps the low levels near the floor.
 *  The step starts at the range minimum or {@link MIN_THINKING_BUDGET}, whichever is higher. */
export function budgetForEffort(effort: UserIntent["effort"], range: Range): number {
  const index = effort === undefined || effort === EFFORT_OFF ? EFFORT_LEVELS.length - 1 : EFFORT_LEVELS.indexOf(effort);
  const fraction = (index + 1) / EFFORT_LEVELS.length;
  const base = Math.min(Math.max(range.min, MIN_THINKING_BUDGET), range.max);
  return Math.round(base * (range.max / base) ** fraction);
}

function resolveBudget(requested: number | undefined, range: Range | undefined, effort: UserIntent["effort"]): number | undefined {
  if (range === undefined) {
    return requested;
  }
  return clampRange(requested ?? budgetForEffort(effort, range), range);
}

// The minimum visible/structured output kept BELOW `maxOutputTokens` when a budget-mode reasoning budget
// is in scope: on Anthropic / OR-responses the budget is spent WITHIN the output cap.
const MIN_VISIBLE_OUTPUT_RESERVE = 512;

function clampBudgetToOutput(budgetTokens: number, maxOutputTokens: number | undefined, range: Range | undefined, warnings: ScrubbedWarning[]): number {
  if (maxOutputTokens === undefined) {
    return budgetTokens;
  }
  const headroom = maxOutputTokens - MIN_VISIBLE_OUTPUT_RESERVE;
  if (budgetTokens <= headroom) {
    return budgetTokens;
  }
  const clamped = Math.max(range?.min ?? MIN_VISIBLE_OUTPUT_RESERVE, headroom);
  warnings.push({
    appliedBudget: clamped,
    code: WARNING_CODE.reasoningBudgetClamped,
    message: ownText`reasoning budget ${budgetTokens} exceeds the output cap ${maxOutputTokens}: clamped to ${clamped} to keep ~${MIN_VISIBLE_OUTPUT_RESERVE} tokens for the visible output`,
  });
  return clamped;
}

function resolveDisplay(
  wanted: UserIntent["thinkingDisplay"],
  modes: ResolvedReasoning["display"][] | undefined,
  warnings: ScrubbedWarning[],
): ResolvedReasoning["display"] {
  if (wanted === undefined) {
    return;
  }
  if (modes?.includes(wanted) !== true) {
    // The hide is honoured on every route by the executor's drop, so it is never reported as ignored.
    if (wanted !== HIDDEN_DISPLAY) {
      warnings.push({ code: WARNING_CODE.displayDropped, message: ownText`thinkingDisplay "${wanted}" ignored: model does not support it` });
    }
    return;
  }
  return wanted;
}

// The adaptive display default. On the direct wire, adaptive thinking with no `display` streams no reasoning text while
// still billing reasoning tokens, so an absent display is "no trace at all", not "the model's choice". An adaptive model
// that advertises the summarized mode gets it unless the user picked something else. Budget and effort modes are
// untouched, and it is inert on the openrouter route: that transport spells no display, and OpenRouter sets
// `summarized` upstream by itself.
const DEFAULT_ADAPTIVE_DISPLAY = "summarized";

function defaultDisplay(r: GenerationCapability["reasoning"]): ResolvedReasoning["display"] {
  return r.mode === "adaptive" && r.displayModes?.includes(DEFAULT_ADAPTIVE_DISPLAY) === true ? DEFAULT_ADAPTIVE_DISPLAY : undefined;
}

// Mandatory-reasoning clamp: a model whose descriptor says `mandatory` rejects `effort:'none'` at the wire, so a
// CHOSEN off clamps up, to the lowest level the route's wire spells (`spelled`; absent means every level). A level the
// wire cannot spell would be dropped there and the turn would run at the model's default, so the clamp never names it.
// An unset effort is left unset: the wire then sends no field and the model uses its default.
function clampMandatoryEffort(
  r: GenerationCapability["reasoning"],
  effort: UserIntent["effort"],
  warnings: ScrubbedWarning[],
  spelled?: readonly EffortLevel[],
): UserIntent["effort"] {
  if (r.mandatory !== true || effort !== EFFORT_OFF) {
    return effort;
  }
  // A model whose thinking is on or off at no level has no level to clamp to: the off is not sent, so it thinks as it
  // always does.
  if (r.effortLevels?.length === 0) {
    warnings.push({
      code: WARNING_CODE.reasoningMandatoryClamp,
      message: ownText`reasoning is mandatory on this model: effort "${effort}" ignored, it thinks by default`,
    });
    return;
  }
  const lowest = lowestEffort(r.effortLevels, spelled);
  warnings.push({
    appliedEffort: lowest,
    code: WARNING_CODE.reasoningMandatoryClamp,
    message: ownText`reasoning is mandatory on this model: clamped effort "${effort}" up to the lowest supported "${lowest}"`,
  });
  return lowest;
}

// The on/off decision, before any budget, display or effort spelling, over the effort that survived the mandatory
// clamp. Two facts, one derivation, so the halves that read them cannot drift:
//  - `enabled`: the wire spells reasoning on at a level (an effort resolved). Unset is not enabled: the wire then sends
//    no reasoning field.
//  - `on`: reasoning runs this turn, the one home for that question (the carry coherence rule reads it). The model can
//    reason and the caller did not choose off; an unset effort runs at the model's own default, which is on unless the
//    model advertises reasoning off by default.
// The clamp's warning goes to the caller's sink, so the funnel emits it once (from `resolveReasoning`) and the
// carry-only reader passes a throwaway.
function reasoningEnabledFor(
  params: UserIntent,
  capability: GenerationCapability,
  warnings: ScrubbedWarning[],
  spelled?: readonly EffortLevel[],
): { enabled: boolean; on: boolean; effort: UserIntent["effort"] } {
  const r = capability.reasoning;
  const effort = clampMandatoryEffort(r, effectiveEffort(params, capability), warnings, spelled);
  const defaultOff = effort === undefined && r.mandatory !== true && r.defaultEnabled === false;
  return { enabled: r.enabled && effort !== undefined && effort !== EFFORT_OFF, on: r.enabled && effort !== EFFORT_OFF && !defaultOff, effort };
}

/** Whether the model reasons on this turn: the one home for that question. It reasons when the turn sends reasoning,
 *  and when the turn leaves its effort unset on a model that reasons unless told not to or must reason. The clamp's
 *  warnings are the funnel's to emit, so this read discards them. */
export function reasoningOnThisTurn(intent: UserIntent, capability: GenerationCapability): boolean {
  return reasoningEnabledFor(intent, capability, []).on;
}

// What a chat template's own thinking switch is told this turn, on a row that has one (`features.thinkingOff`: the
// template kwargs, or the effort field's off word). `true` or `false` when the preset chose (after the mandatory clamp);
// with the preset unset, `false` on a turn that attaches terminal tools, because a folded turn needs prose and state in
// one completion and a template that thinks answers with the calls alone, unless the model's reasoning is mandatory,
// which is never told off; otherwise `undefined`, and the server's own default stands. A side-generation posture always
// chooses.
function templateThinkingFor(params: UserIntent, capability: GenerationCapability, terminalToolsAttached: boolean, posture: ChatPosture): boolean | undefined {
  const intent = postureIntent(params, capability, posture, []);
  const presetChose = intent.effort !== undefined || intent.thinkingBudgetTokens !== undefined;
  const { enabled, effort } = reasoningEnabledFor(intent, capability, []);
  if (presetChose) {
    if (enabled) {
      return true;
    }
    if (effort === EFFORT_OFF) {
      return false;
    }
  } else if (enabled && capability.reasoning.defaultEnabled === false) {
    // A model off by default that the switch left on sends its default effort (`effectiveEffort`), so the template is told
    // to think as well: the wire and the readout both say on.
    return true;
  }
  return terminalToolsAttached && capability.reasoning.mandatory !== true ? false : undefined;
}

/** The one home for "how much of the model's own prior thinking rides back". Read by the funnel (which folds the drop
 *  warning onto the turn) and, with a throwaway sink, by the chat engine, which must know the rung before the first
 *  leg: the `conversation` materialization happens at the history-build seam, upstream of any wire call.
 *
 *  Two gates, both dropping to `off` with the ordinary `sampling_knob_dropped` warning rather than greying a control the
 *  user cannot reason about:
 *   1. The turn can return reasoning or signed between-tools progress. Progress-only mode keeps at most the
 *      current tool chain because its thinking object forbids prefix-mismatch recovery.
 *   2. CAPABILITY: `reasoning.replay: "none"` means the wire refuses replayed thinking outright.
 *  Then one clamp, with `carry_reasoning_downgraded`: `conversation` on a prefix-bound model runs as `tool-chain`
 *  on a route where a prefix edit could fail the turn. Inside one turn's tool loop the prefix does not change.
 *  The `text` rung needs no arm here: the parts carry their prose either way, and a wire that round-trips no
 *  provenance simply receives a part whose `meta` its converter ignores. */
export function resolveCarryReasoning(params: UserIntent, capability: GenerationCapability, warnings: ScrubbedWarning[]): CarryReasoning {
  const wanted = params.carryReasoning ?? CARRY_REASONING_DEFAULT;
  if (wanted === "off") {
    return "off";
  }
  // The engine hands in the preset's raw params; the chat posture's intent is what the turn runs.
  const on = reasoningOnThisTurn(postureIntent(params, capability, "chat", []), capability);
  const progressOnly = !on && reasoningOffModeOf(capability) === "between-tools";
  if (!(on || progressOnly)) {
    warnings.push(droppedKnob("carryReasoning", ownText`${CARRY_NEEDS_REASONING_WARNING}`));
    return "off";
  }
  if (reasoningReplayOf(capability) === "none") {
    warnings.push(droppedKnob("carryReasoning", ownText`${CARRY_UNSUPPORTED_WARNING}`));
    return "off";
  }
  if (wanted === "conversation" && progressOnly) {
    warnings.push({
      code: WARNING_CODE.carryReasoningDowngraded,
      knob: "carryReasoning",
      message: ownText`Conversation carry was limited to the current tool chain. The between-tools mode cannot recover a signed progress block after a prefix edit.`,
    });
    return "tool-chain";
  }
  if (wanted === "conversation" && bindsThinkingToPrefix(capability) && !survivesPrefixEdit(capability)) {
    warnings.push({ code: WARNING_CODE.carryReasoningDowngraded, knob: "carryReasoning", message: ownText`${CARRY_PREFIX_WARNING}` });
    return "tool-chain";
  }
  return wanted;
}

/** The reasoning a turn asks for once its posture has spoken. An explicit effort
 *  stands as given. A budget with no effort is a choice to reason at that budget (a chat turn on an adaptive model
 *  keeps the house default effort instead, with the budget dropped loudly). Otherwise a side-generation call runs
 *  reasoning OFF (a summary is not worth thinking tokens), through the same mandatory clamp a chat turn takes: a
 *  model whose reasoning is mandatory runs at its least effort or budget with `reasoning_mandatory_clamp`, never a
 *  bare off it would refuse. A chat turn with nothing set keeps the model's default. */
export function postureIntent(params: UserIntent, capability: GenerationCapability, posture: ChatPosture, warnings: ScrubbedWarning[]): UserIntent {
  const r = capability.reasoning;
  const explicitOff = params.effort === EFFORT_OFF;
  const choseLevel = params.effort !== undefined && !explicitOff;
  const { reasoningOffUnstated } = postureFactsOf(posture);
  // A side-generation `none` alone is the task posture's floor; beside a budget it is the role preset's own off.
  if (choseLevel || (explicitOff && (!reasoningOffUnstated || params.thinkingBudgetTokens !== undefined))) {
    return params;
  }
  if (params.thinkingBudgetTokens !== undefined) {
    return !reasoningOffUnstated && r.mode === "adaptive" ? params : { ...params, ...budgetIntent(capability, params.thinkingBudgetTokens, warnings) };
  }
  if (!reasoningOffUnstated) {
    return params;
  }
  return {
    ...params,
    effort: EFFORT_OFF,
    ...(r.mode === "budget" && r.mandatory === true && r.budgetRange !== undefined ? { thinkingBudgetTokens: r.budgetRange.min } : {}),
  };
}

/** The thinking room for an effort level on a model that states no budget range: a house sizing allowance from the
 *  Messages API's documented budget minimum up to a top the output cap can still hold. It sizes the cap and is never
 *  sent as a budget. The effort ladder maps onto it the way a budget model's own range does. */
export const REASONING_ALLOWANCE_RANGE: Range = { min: MIN_THINKING_BUDGET, max: 32_000 };
/** An effort-mode model that names no default effort reasons at a level the wire does not say: size for high. */
export const UNSTATED_ALLOWANCE_EFFORT: EffortLevel = "high";

// The lowest effort level whose share of `range` covers `budget`, so the room an effort wire leaves is never
// smaller than the budget the user asked for; the model's top level when none does.
function effortForBudget(budget: number, levels: readonly EffortLevel[] | undefined, range: Range): EffortLevel {
  const pool = (levels !== undefined && levels.length > 0 ? levels : EFFORT_LEVELS).toSorted((a, b) => EFFORT_LEVELS.indexOf(a) - EFFORT_LEVELS.indexOf(b));
  // `pool` is never empty (every level when the model lists none), so the fallback is its highest level.
  return pool.find((level) => budgetForEffort(level, range) >= budget) ?? pool.reduce((_, level) => level);
}

// A budget with no effort: a budget-mode model runs it as given; a model that reasons by effort runs the level that
// covers it, and says so here, so the budget leaves the intent and the reasoning fold does not drop it a second time.
function budgetIntent(capability: GenerationCapability, budget: number, warnings: ScrubbedWarning[]): UserIntent {
  const r = capability.reasoning;
  const level = effortForBudget(budget, r.effortLevels, r.budgetRange ?? REASONING_ALLOWANCE_RANGE);
  if (r.mode === "budget") {
    return { effort: level, thinkingBudgetTokens: budget };
  }
  if (r.enabled) {
    const message = ownText`reasoning budget ${budget} ran as effort "${level}": this model reasons by effort level and takes no token budget`;
    warnings.push(
      r.mode === "adaptive"
        ? { code: WARNING_CODE.adaptiveBudgetDropped, message }
        : { code: WARNING_CODE.samplingKnobDropped, knob: "thinkingBudgetTokens", message },
    );
  }
  return { effort: level, thinkingBudgetTokens: undefined };
}

// The visible answer a budget beside the cap never takes: half the visible cap, kept between these bounds and never
// more than the visible cap itself.
const VISIBLE_RESERVE_MIN = 1024;
const VISIBLE_RESERVE_MAX = 4096;

function visibleReserve(visible: number): number {
  return Math.min(visible, Math.min(Math.max(Math.round(visible / 2), VISIBLE_RESERVE_MIN), VISIBLE_RESERVE_MAX));
}

/** How the output cap and a reasoning budget share the model's own output cap on this turn. The budget sits beside
 *  the visible cap rather than inside it where the cap `grows` to fit the reasoning (a side-generation call) or the
 *  wire's SDK `adds` the budget to the cap it sends. A wire whose body `requires` a cap sends the model's stated
 *  ceiling when the intent states none. */
export interface OutputSizing {
  readonly visible: number | undefined;
  readonly modelMax: number;
  readonly grows: boolean;
  readonly adds: boolean;
  readonly requires: boolean;
  /** The effort levels the route's reasoning channel spells; absent when it spells every level. */
  readonly spelled?: readonly EffortLevel[] | undefined;
}

// The effort levels each reasoning channel spells as given; `undefined` spells every level. A level outside the list is
// dropped or respelled by the channel's speller, so the mandatory clamp lands only on a listed one. Google's speller
// respells by the model's own level table and names the respelling.
const CHANNEL_EFFORTS: { readonly [C in ReasoningChannel]: readonly EffortLevel[] | undefined } = {
  "effort-word": undefined,
  "openrouter-block": undefined,
  "anthropic-thinking": ANTHROPIC_EFFORTS,
  "google-thinking-config": undefined,
  // `agentSdkEffortOf` respells `minimal` as `low`, so the SDK spells the Messages vocabulary.
  "agent-sdk-thinking": ANTHROPIC_EFFORTS,
};

/** The sizing of one turn: its visible cap and the model's, the posture, and what the route does with a budget. */
export function outputSizingOf(visible: number | undefined, modelMax: number, posture: ChatPosture, route: OutputRoute): OutputSizing {
  return {
    visible,
    modelMax,
    grows: postureFactsOf(posture).growsOutputCap,
    adds: route.features.thinkingBudgetAddsToCap,
    requires: route.features.outputCapRequired,
    spelled: channelEfforts(route.features.reasoningChannel),
  };
}

function channelEfforts(channel: ReasoningChannel | undefined): readonly EffortLevel[] | undefined {
  return channel === undefined ? undefined : CHANNEL_EFFORTS[channel];
}

// A budget beside the visible cap takes what the model's own cap leaves beside the visible answer. Where that is
// less than the least the model thinks with, it takes part of the visible cap, never below
// `visibleReserve`: the budget shrinks before the visible reply does. The model refuses a budget under its
// range minimum, so where even that minimum does not fit beside the reserve, the minimum runs and the visible
// reply gives way.
function fitBudgetBeside(budgetTokens: number, sizing: OutputSizing, range: Range | undefined, warnings: ScrubbedWarning[]): number {
  const visible = sizing.visible ?? 0;
  const least = range?.min ?? MIN_THINKING_BUDGET;
  // A wire that requires a cap sends the model's ceiling when the intent states none (`statedCeilingCap`), and the
  // budget comes out of that ceiling: the visible reply keeps the reserve a ceiling-sized cap would keep.
  const fromCeiling = sizing.visible === undefined && sizing.requires && Number.isFinite(sizing.modelMax);
  const room = fromCeiling
    ? sizing.modelMax - visibleReserve(sizing.modelMax)
    : Math.max(sizing.modelMax - visible, Math.min(least, sizing.modelMax - visibleReserve(visible)));
  if (budgetTokens <= room) {
    return budgetTokens;
  }
  const applied = Math.max(room, range?.min ?? 0);
  const beside = fromCeiling ? ownText`the visible reserve ${sizing.modelMax - room}` : ownText`the visible cap ${visible}`;
  warnings.push({
    appliedBudget: applied,
    code: WARNING_CODE.reasoningBudgetClamped,
    message:
      applied > room
        ? ownText`reasoning budget ${budgetTokens} does not fit beside ${beside} within the model's ${sizing.modelMax}: runs at the model's least budget ${applied}, and the visible reply shrinks to fit`
        : ownText`reasoning budget ${budgetTokens} does not fit beside ${beside} within the model's ${sizing.modelMax}: clamped to ${applied}`,
  });
  return applied;
}

// At `high` and below a model thinks about as much as at its own default (`docs/law/google-gemini-api-surface.md`,
// Thinking), so the risk of an empty reply is the model's and not the pick's. Only a pick above it gets the note.
const CAP_NOTE_ABOVE: EffortLevel = "high";

// A picked effort above `CAP_NOTE_ABOVE` whose thinking room passes the reply cap it shares says so. The pick still rides
// as chosen; a side-generation call grows its cap to fit and needs no note.
function noteEffortFillsCap(effort: EffortLevel | undefined, capability: GenerationCapability, sizing: OutputSizing, warnings: ScrubbedWarning[]): void {
  const visible = sizing.visible;
  if (effort === undefined || visible === undefined || sizing.grows || EFFORT_LEVELS.indexOf(effort) <= EFFORT_LEVELS.indexOf(CAP_NOTE_ABOVE)) {
    return;
  }
  const room = budgetForEffort(effort, capability.reasoning.budgetRange ?? REASONING_ALLOWANCE_RANGE);
  if (visible < room && maxOutputCoversThinking(capability, { thinkingBudgetAddsToCap: sizing.adds })) {
    warnings.push({
      code: WARNING_CODE.effortMayFillOutputCap,
      message: ownText`effort "${effort}" can think for about ${room} tokens, past the ${visible}-token reply cap its thinking shares: the reply may end empty`,
    });
  }
}

// The off turn: no effort, display or budget rides it, so the model's off spelling (`between-tools` takes no other
// field) is legal whatever the caller's other knobs said. A model that cannot reason has no off to spell.
function offReasoning(capability: GenerationCapability, chosen: boolean): ResolvedReasoning {
  const r = capability.reasoning;
  if (!r.enabled) {
    return { mode: r.mode, enabled: false };
  }
  return { mode: r.mode, enabled: false, offMode: reasoningOffModeOf(capability), ...(chosen ? { offChosen: true } : {}) };
}

// A turn that asks a model which cannot reason for an effort is told so, as a level the model does not list is.
function noteEffortWithoutReasoning(
  params: UserIntent,
  reasoning: GenerationCapability["reasoning"],
  effort: UserIntent["effort"],
  warnings: ScrubbedWarning[],
): void {
  if (!reasoning.enabled && statesEffort(params) && effort !== undefined && effort !== EFFORT_OFF) {
    warnings.push({ code: WARNING_CODE.effortDropped, message: ownText`effort "${effort}" ignored: this model does not reason on this route` });
  }
}

// One turn's reasoning ask: the posture's intent, the caller's own intent before the posture spoke, and the sink.
interface ReasoningTurn {
  readonly intent: UserIntent;
  readonly asked: UserIntent;
  readonly warnings: ScrubbedWarning[];
}

// The caller's effort beside a budget. Without a stated budget the effort sized it, so it was used; with one, a model
// that takes no effort beside its budget drops the effort by name.
function effortBesideBudget(turn: ReasoningTurn, r: GenerationCapability["reasoning"], effort: UserIntent["effort"]): EffortLevel | undefined {
  const { asked, warnings } = turn;
  if (!statesEffort(asked) || effort === undefined || effort === EFFORT_OFF) {
    return undefined;
  }
  if (r.budgetEffortLevels !== undefined) {
    return resolveEffort(effort, r.budgetEffortLevels, warnings);
  }
  if (asked.thinkingBudgetTokens !== undefined) {
    warnings.push({ code: WARNING_CODE.effortDropped, message: ownText`effort "${effort}" ignored: this model takes a thinking budget, not an effort` });
  }
  return undefined;
}

// The budget arm. Its effort is only one the caller stated, on a model that takes one beside its budget: the posture
// derives an effort from a budget alone so that thinking turns on (`budgetIntent`), and that level is no ask of the
// caller's.
function budgetReasoning(
  turn: ReasoningTurn,
  r: GenerationCapability["reasoning"],
  effort: UserIntent["effort"],
  sizing: OutputSizing,
): Extract<ResolvedReasoning, { mode: "budget" }> {
  const { intent, warnings } = turn;
  const rawBudget = resolveBudget(intent.thinkingBudgetTokens, r.budgetRange, effort);
  const fitted = (budget: number): number =>
    sizing.grows || sizing.adds
      ? fitBudgetBeside(budget, sizing, r.budgetRange, warnings)
      : clampBudgetToOutput(budget, sizing.visible, r.budgetRange, warnings);
  const budgetTokens = rawBudget !== undefined ? fitted(rawBudget) : undefined;
  const beside = effortBesideBudget(turn, r, effort);
  return { mode: "budget", enabled: true, ...(budgetTokens !== undefined ? { budgetTokens } : {}), ...(beside !== undefined ? { effort: beside } : {}) };
}

/** The reasoning a turn resolves to, over the posture's intent. A side-generation call reads only its reply text, so
 *  it asks for no reasoning display. */
export function resolveReasoning(turn: ReasoningTurn, capability: GenerationCapability, sizing: OutputSizing): ResolvedReasoning {
  const { intent: params, warnings } = turn;
  const r = capability.reasoning;
  const { enabled, effort } = reasoningEnabledFor(params, capability, warnings, sizing.spelled);
  if (!enabled) {
    noteEffortWithoutReasoning(params, r, effort, warnings);
    return offReasoning(capability, effort === EFFORT_OFF);
  }
  const display = sizing.grows ? undefined : (resolveDisplay(params.thinkingDisplay, r.displayModes, warnings) ?? defaultDisplay(r));
  const displayPart = display !== undefined ? { display } : {};
  if (r.mode === "budget") {
    return { ...budgetReasoning(turn, r, effort, sizing), ...displayPart };
  }
  // D41: every budget-less mode drops a budget LOUDLY, adaptive and effort alike.
  if (params.thinkingBudgetTokens !== undefined) {
    warnings.push(
      r.mode === "adaptive"
        ? { code: WARNING_CODE.adaptiveBudgetDropped, message: ownText`${ADAPTIVE_BUDGET_WARNING}` }
        : droppedKnob("thinkingBudgetTokens", ownText`${EFFORT_BUDGET_WARNING}`),
    );
  }
  // A default effort the model does not list is dropped unannounced (`statesEffort`), so its warning goes nowhere.
  const resolvedEffort = resolveEffort(effort, r.effortLevels, statesEffort(params) ? warnings : []);
  noteEffortFillsCap(statesEffort(params) ? resolvedEffort : undefined, capability, sizing, warnings);
  return { mode: r.mode, enabled, ...(resolvedEffort !== undefined ? { effort: resolvedEffort } : {}), ...displayPart };
}

// ── the api spellings ──────────────────────────────────────────────────────────────────────────────────────────

// What a speller reads: the decision, the template state, the carry rung and the route.
interface SpellArgs {
  readonly connection: Resolved;
  readonly generation: GenerationCapability;
  readonly resolved: ResolvedReasoning;
  readonly templateThinking: boolean | undefined;
  readonly carry: CarryReasoning;
  /** The caller chose a display; a channel with no display field says it dropped one. */
  readonly displayAsked: boolean;
  /** The turn states its effort (`statesEffort`); a channel that cannot send it says it dropped one. */
  readonly effortAsked: boolean;
  readonly warnings: ScrubbedWarning[];
}

// One channel's spelling and what the wire is told by it.
interface Spelled<C extends ReasoningChannel> {
  readonly spelling: Extract<ReasoningSpelling, { readonly channel: C }>;
  readonly trait: ReasoningTrait;
}

// What an enabled reasoning mode tells the wire: a budget is the manual one, every other mode turns reasoning on.
const ENABLED_TRAIT = {
  none: "on",
  effort: "on",
  budget: "manual-budget",
  adaptive: "on",
} as const satisfies Readonly<Record<ResolvedReasoning["mode"], ReasoningTrait>>;

function traitOf(resolved: ResolvedReasoning): ReasoningTrait {
  if (resolved.enabled) {
    return ENABLED_TRAIT[resolved.mode];
  }
  return resolved.offChosen === true ? "off" : "unsent";
}

// The V4 vocabulary: our `max` rides as `xhigh` unless the row declares the wire spells `max` itself
// (`features.effortMaxLiteral`).
function wireEffortOf(effort: EffortLevel, maxLiteral: boolean): EffortLevel {
  return effort === "max" && !maxLiteral ? "xhigh" : effort;
}

const EFFORT_UNSENT = "effort ignored: this endpoint's row spells no reasoning-effort field";
const DISPLAY_UNSENT = "thinkingDisplay ignored: this route's reasoning field has no display";
const BUDGET_UNSENT = "thinkingBudgetTokens ignored: this endpoint's row spells no reasoning-budget field";
export const MANDATORY_REPLAY_WARNING = ownText`reasoning is mandatory on this endpoint: the turn ran at the model's own effort`;

// OpenRouter's `reasoning` block. An off is `effort: "none"`, which OpenRouter forwards as the model's off; an unset
// effort sends no block, so the model runs at its own default rather than a hidden off.
//
// Trap: an adaptive row's block carries `effort: "max"` though OpenRouter's typed effort union has no `max` member. It
// reaches the wire because the block travels in the chat body unvalidated. It rides verbatim only on the adaptive
// (Claude) rows, which OpenRouter forwards upstream as `output_config.effort: "max"`. Every other model keeps the V4
// mapping (`max` → `xhigh`), because a catalog with no allowlist folds to every level and cannot prove the upstream
// takes `max`.
function openRouterBlock(resolved: ResolvedReasoning): OpenRouterReasoningBlock | undefined {
  if (!resolved.enabled) {
    return resolved.offChosen === true ? { effort: EFFORT_OFF } : undefined;
  }
  if (resolved.budgetTokens !== undefined) {
    return { [OPENROUTER_BUDGET_KEY]: resolved.budgetTokens };
  }
  // On with no effort chosen or advertised: `enabled` alone, so the upstream's own default applies (OpenRouter's
  // reasoning-tokens guide: `enabled: true` runs the model's default effort), never a level the model did not state.
  if (resolved.effort === undefined) {
    return { enabled: true };
  }
  return { effort: resolved.mode === "adaptive" ? resolved.effort : wireEffortOf(resolved.effort, false) };
}

// The `reasoning_effort` word. A chosen off is `none`, except on a row whose thinking switch is the template kwarg:
// there the kwarg is the off, and `none` beside it would contradict it. A row whose switch IS the effort word sends
// `none` whenever the template must not think. An unset effort sends nothing, so the model reasons at its own default.
function effortWord(args: SpellArgs): ReasoningWord | undefined {
  const { features } = args.connection;
  if (args.templateThinking === false && features.thinkingOff === THINKING_OFF_SPELLING.reasoningEffort) {
    return EFFORT_OFF;
  }
  if (args.resolved.enabled) {
    return args.resolved.effort === undefined ? undefined : wireEffortOf(args.resolved.effort, features.effortMaxLiteral);
  }
  if (args.templateThinking === false && features.thinkingOff === CHAT_BODY_KEY.chatTemplateKwargs) {
    return;
  }
  return args.resolved.offChosen === true ? EFFORT_OFF : undefined;
}

// The word, where the row spells `reasoning_effort`; a level the row cannot spell is named.
function compatibleWord(args: SpellArgs): ReasoningWord | undefined {
  const spellsEffort = args.connection.features.effort === EFFORT_SPELLING.reasoningEffort;
  if (args.resolved.enabled && args.resolved.effort !== undefined && !spellsEffort) {
    dropEffort(args, ownText`${EFFORT_UNSENT}`);
  }
  return spellsEffort ? effortWord(args) : undefined;
}

// The thinking budget under the row's own body field, or a warning and nothing where the row names none.
function budgetBody(args: SpellArgs): Readonly<Record<string, number>> {
  const budget = args.resolved.enabled ? args.resolved.budgetTokens : undefined;
  if (budget === undefined) {
    return {};
  }
  const field = args.connection.features.reasoningBudgetField;
  if (field === undefined) {
    args.warnings.push(droppedKnob("thinkingBudgetTokens", ownText`${BUDGET_UNSENT}`));
    return {};
  }
  return { [field]: budget };
}

// Ollama's `think`: the resolved level where the model names it (so `max` stays `max`, never the OpenAI route's
// `xhigh`); a model that names no level takes `true`, which runs no particular level, and the turn is told. An
// on/off-only model switched on with no word takes `true`.
function nativeThinkOf(args: SpellArgs): NativeThinkPlan | undefined {
  if (!NATIVE_CHAT_DEFS[args.connection.features.nativeChat].takesThink) {
    return;
  }
  const levels = args.generation.reasoning.effortLevels;
  const effort = args.resolved.enabled ? args.resolved.effort : undefined;
  const bare = args.templateThinking === true && levels?.length === 0 ? true : undefined;
  if (effort === undefined) {
    return { bare, leveled: { value: true } };
  }
  if (levels?.includes(effort) === true) {
    return { bare, leveled: { value: effort } };
  }
  const warning: ScrubbedWarning = {
    code: WARNING_CODE.effortDropped,
    message: ownText`effort "${effort}" sent as on: Ollama states no thinking level for this model, so it runs its own`,
  };
  return { bare, leveled: { value: true, ...(args.effortAsked ? { warning } : {}) } };
}

// Whether a word turns reasoning off: `none` does and every level turns it on. Total over the words, so a new word is
// decided here rather than falling into the levels.
const WORD_TURNS_OFF = {
  none: true,
  minimal: false,
  low: false,
  medium: false,
  high: false,
  xhigh: false,
  max: false,
} as const satisfies Record<ReasoningWord, boolean>;

// What a word tells the wire: `none` is an off, a level is on, no word leaves the model's default.
function wordTrait(word: ReasoningWord | undefined, resolved: ResolvedReasoning): ReasoningTrait {
  const budgeted = resolved.enabled && resolved.mode === "budget";
  if (word === undefined) {
    return budgeted ? "manual-budget" : "unsent";
  }
  if (WORD_TURNS_OFF[word]) {
    return "off";
  }
  return budgeted ? "manual-budget" : "on";
}

// A resolved effort the channel cannot send is dropped by name, where the turn states it.
function dropEffort(args: SpellArgs, message: ScrubbedText): void {
  if (args.effortAsked) {
    args.warnings.push({ code: WARNING_CODE.effortDropped, message });
  }
}

// The hidden display, which OpenRouter's chat block spells as `exclude` and Google's config as no thoughts, and which
// every route honours by the executor's drop of returned reasoning (`roles/executor.ts`). The
// capability states it only on the routes that honour it (a curated row per route), so this reads the resolved display.
export const HIDDEN_DISPLAY = "omitted" satisfies UserIntent["thinkingDisplay"];

function hidesReasoning(args: SpellArgs): boolean {
  return args.resolved.enabled && args.resolved.display === HIDDEN_DISPLAY;
}

// A resolved display the channel has no field for is dropped by name, where the caller chose one.
function dropDisplay(args: SpellArgs): void {
  // The hide needs no field: the executor drops the reasoning a route returns (`roles/executor.ts`).
  if (args.displayAsked && args.resolved.enabled && args.resolved.display !== undefined && args.resolved.display !== HIDDEN_DISPLAY) {
    args.warnings.push({ code: WARNING_CODE.displayDropped, message: ownText`${DISPLAY_UNSENT}` });
  }
}

// OpenRouter's nested block. An OpenRouter off may meet a mandatory-reasoning endpoint, so it names the one replay
// without the block.
function openRouterSpelling(args: SpellArgs): Spelled<"openrouter-block"> {
  const hidden = hidesReasoning(args);
  if (!hidden) {
    dropDisplay(args);
  }
  const level = openRouterBlock(args.resolved);
  const block: OpenRouterReasoningBlock | undefined = hidden ? { ...level, exclude: true } : level;
  const replay =
    args.resolved.offChosen === true ? { warning: { code: WARNING_CODE.reasoningMandatoryClamp, message: MANDATORY_REPLAY_WARNING } as const } : undefined;
  return { spelling: { channel: "openrouter-block", block, replay }, trait: traitOf(args.resolved) };
}

// The effort word, the route's budget field and its template switches, on any OpenAI-shaped body.
function effortWordSpelling(args: SpellArgs): Spelled<"effort-word"> {
  dropDisplay(args);
  const word = compatibleWord(args);
  const templateOff = word === undefined && args.templateThinking === false && args.connection.features.thinkingOff === CHAT_BODY_KEY.chatTemplateKwargs;
  const spelling: EffortWordSpelling = {
    channel: "effort-word",
    word,
    budgetBody: budgetBody(args),
    templateOff,
    ...templateSwitches(args),
    nativeThink: nativeThinkOf(args),
  };
  // A turn the template must not think on reads off only where the wire carries an off: a row with no template switch
  // sends nothing, so the model reasons at its own default.
  const offSent = templateOff || spelling.templateKwargs[ENABLE_THINKING_KWARG] === false || spelling.budgetOff !== undefined;
  return { spelling, trait: offSent ? "off" : wordTrait(word, args.resolved) };
}

// The template switches a compatible turn writes, beside the user's own body and never over a key it decides.
//  - The thinking switch rides on a row whose switch is the template kwarg.
//  - A carry rung of off tells the template not to replay prior thinking (llama.cpp `common/chat.cpp` reads
//    `preserve_reasoning` per request), only on a turn that already sends the thinking switch, so a proxy that refuses
//    `chat_template_kwargs` never starts seeing the key.
//  - A turn the template must not think on also sends the row's reasoning budget at 0, because some templates keep
//    reasoning under a JSON-schema response format with the thinking switch alone. A budget of 0 would cancel a
//    thinking-on the user's own body set, so their switch leaves the budget alone.
function templateSwitches(args: SpellArgs): Pick<EffortWordSpelling, "templateKwargs" | "budgetOff"> {
  const { features } = args.connection;
  const kwargsSwitch = args.templateThinking !== undefined && features.thinkingOff === CHAT_BODY_KEY.chatTemplateKwargs;
  const userThinking = userDecidesTemplateKwarg(args.connection, ENABLE_THINKING_KWARG);
  const templateKwargs = {
    ...(kwargsSwitch && !userThinking ? { [ENABLE_THINKING_KWARG]: args.templateThinking } : {}),
    ...(kwargsSwitch && args.carry === "off" && !userDecidesTemplateKwarg(args.connection, PRESERVE_REASONING_KWARG)
      ? { [PRESERVE_REASONING_KWARG]: false }
      : {}),
  };
  const field = features.reasoningBudgetField;
  const switchNamed = features.thinkingOff !== THINKING_OFF_SPELLING.none;
  const budgetOff =
    args.templateThinking === false && field !== undefined && switchNamed && !userOwnedBodyKeys(args.connection).has(field) && !userThinking
      ? field
      : undefined;
  return { templateKwargs, budgetOff };
}

/** The off `thinking` block per the model's off mode. `between_tools` takes no other thinking field: a `display`
 *  or `block_binding` beside it is a 400. */
export const ANTHROPIC_OFF_THINKING = {
  disabled: { type: "disabled" },
  "between-tools": { type: "between_tools" },
} as const satisfies Readonly<Record<NonNullable<ResolvedReasoning["offMode"]>, AnthropicThinking>>;

function anthropicEffortOf(effort: EffortLevel | undefined, args: SpellArgs): AnthropicEffort | undefined {
  if (effort === undefined) {
    return;
  }
  const found = ANTHROPIC_EFFORTS.find((word) => word === effort);
  if (found === undefined) {
    dropEffort(args, quotedText(`turn effort "${effort}" ignored: the anthropic wire spells ${ANTHROPIC_EFFORTS.join(" | ")}`, NO_PROVIDER_SECRETS));
  }
  return found;
}

// The Messages API `thinking` block and effort. Preserved thinking: on a prefix-bound model a replayed thinking
// block whose earlier prefix changed is a 400 unless the request asks the API to drop it. Every carry rung replays
// thinking, so every rung asks. The SDK spells `block_binding` and adds its beta. The API also takes the field beside
// `enabled` thinking, but the SDK's `enabled` and `disabled` arms have no `blockBinding` and strip it, so it rides
// only beside adaptive thinking.
function anthropicSpelling(args: SpellArgs): Spelled<"anthropic-thinking"> {
  const { resolved } = args;
  const channel = "anthropic-thinking";
  if (!resolved.enabled) {
    return { spelling: { channel, thinking: ANTHROPIC_OFF_THINKING[resolved.offMode ?? REASONING_OFF_DEFAULT], effort: undefined }, trait: "off" };
  }
  if (resolved.mode === "budget") {
    const thinking: AnthropicThinking = { type: "enabled", ...(resolved.budgetTokens !== undefined ? { budgetTokens: resolved.budgetTokens } : {}) };
    return { spelling: { channel, thinking, effort: anthropicEffortOf(resolved.effort, args) }, trait: "manual-budget" };
  }
  const binding = args.carry !== "off" && bindsThinkingToPrefix(args.generation) ? { blockBinding: { prefixMismatchBehavior: "drop_block" } as const } : {};
  const thinking: AnthropicThinking = { type: "adaptive", ...(resolved.display !== undefined ? { display: resolved.display } : {}), ...binding };
  return { spelling: { channel, thinking, effort: anthropicEffortOf(resolved.effort, args) }, trait: "on" };
}

// Google's `thinkingConfig`: an explicit off is a zero budget; a budget model takes its budget (`-1` lets the model
// choose); a level model takes its level.
function googleSpelling(args: SpellArgs): Spelled<"google-thinking-config"> {
  const { resolved } = args;
  const includeThoughts = !hidesReasoning(args);
  if (includeThoughts) {
    dropDisplay(args);
  }
  const spell = (thinkingConfig: GoogleReasoningSpelling["thinkingConfig"]): GoogleReasoningSpelling => ({ channel: "google-thinking-config", thinkingConfig });
  if (resolved.mode === "none" || !resolved.enabled) {
    return resolved.offChosen === true ? { spelling: spell({ thinkingBudget: 0 }), trait: "off" } : { spelling: spell(undefined), trait: "unsent" };
  }
  if (resolved.mode === "budget") {
    return { spelling: spell({ includeThoughts, thinkingBudget: resolved.budgetTokens ?? -1 }), trait: "manual-budget" };
  }
  const effort = resolved.effort;
  if (effort === undefined) {
    return { spelling: spell({ includeThoughts }), trait: "on" };
  }
  const listed = args.generation.reasoning.effortLevels !== undefined;
  const levelTable = listed ? GOOGLE_THINKING_LEVEL : GOOGLE_UNLISTED_THINKING_LEVEL;
  const thinkingLevel = levelTable[effort];
  if (thinkingLevel !== effort) {
    const spelled = [...new Set(Object.values(levelTable))].join(" | ");
    const levels = listed ? spelled : `${spelled} on a model whose row lists no levels`;
    if (args.effortAsked) {
      args.warnings.push({
        code: WARNING_CODE.effortClamped,
        message: quotedText(`turn effort "${effort}" sent as "${thinkingLevel}": Gemini thinks at ${levels}`, NO_PROVIDER_SECRETS),
        appliedEffort: thinkingLevel,
      });
    }
  }
  return { spelling: spell({ includeThoughts, thinkingLevel }), trait: "on" };
}

// The Agent SDK's effort vocabulary: `minimal` rides as `low`.
function agentSdkEffortOf(effort: EffortLevel | undefined): AnthropicEffort | undefined {
  return effort === "minimal" ? "low" : effort;
}

// The Agent SDK's `thinking`, effort and runtime switch.
function agentSdkSpelling(args: SpellArgs): Spelled<"agent-sdk-thinking"> {
  const { resolved } = args;
  const channel = "agent-sdk-thinking";
  if (!resolved.enabled) {
    return { spelling: { channel, thinking: { type: "disabled" }, effort: undefined, disableThinking: undefined }, trait: "off" };
  }
  const { display } = resolved;
  if (display === "updates") {
    args.warnings.push({ code: WARNING_CODE.displayDropped, message: ownText`The Agent SDK cannot select the progress-updates display.` });
  }
  const displayPart = display === undefined || display === "updates" ? {} : { display };
  let thinking: AgentSdkThinking;
  switch (resolved.mode) {
    case "adaptive":
      thinking = { type: "adaptive", ...displayPart };
      break;
    case "budget":
      thinking = { type: "enabled", ...(resolved.budgetTokens !== undefined ? { budgetTokens: resolved.budgetTokens } : {}), ...displayPart };
      break;
    case "effort":
    case "none":
      thinking = { type: "enabled", ...displayPart };
      break;
    default:
      assertNever(resolved, ownText`agentSdkSpelling`);
  }
  const effort = agentSdkEffortOf(resolved.effort);
  if (effort !== undefined && effort !== resolved.effort && args.effortAsked) {
    args.warnings.push({
      code: WARNING_CODE.effortClamped,
      message: quotedText(
        `turn effort "${String(resolved.effort)}" sent as "${effort}": the Agent SDK has no ${String(resolved.effort)} effort`,
        NO_PROVIDER_SECRETS,
      ),
      appliedEffort: effort,
    });
  }
  const spelling: AgentSdkReasoningSpelling = { channel, thinking, effort, disableThinking: false };
  return { spelling, trait: traitOf(resolved) };
}

// One speller per reasoning channel. A mapped table, so a new channel fails `tsc` here until it has one.
const REASONING_SPELLERS: { readonly [C in ReasoningChannel]: (args: SpellArgs) => Spelled<C> } = {
  "effort-word": effortWordSpelling,
  "openrouter-block": openRouterSpelling,
  "anthropic-thinking": anthropicSpelling,
  "google-thinking-config": googleSpelling,
  "agent-sdk-thinking": agentSdkSpelling,
};

/** What the reasoning planner reads beyond the route: the funnel's resolved knobs and the turn's own posture. */
export interface ReasoningAsk {
  readonly params: UserIntent;
  readonly posture: ChatPosture;
  readonly terminalToolsAttached: boolean;
  readonly knobs: ResolvedChatKnobs;
}

type SpelledCandidate<A extends ChatApi, T extends CandidateTag> = Candidate<ReasoningOption<A>, ReasoningTrait> & { readonly tag: T };

// One candidate in the route's channel, or `undefined` where the api's body has no field for that channel.
function spellCandidate<A extends ChatApi, T extends CandidateTag>(api: A, tag: T, args: Omit<SpellArgs, "warnings">): SpelledCandidate<A, T> | undefined {
  const warnings: ScrubbedWarning[] = [];
  const spelled = REASONING_SPELLERS[args.connection.features.reasoningChannel]({ ...args, warnings });
  const spelling: ReasoningSpelling = spelled.spelling;
  return spellingRidesApi(api, spelling) ? { tag, option: { resolved: args.resolved, spelling }, trait: spelled.trait, warnings } : undefined;
}

export function channelRefusal(connection: Resolved): string {
  return `this route names the ${connection.features.reasoningChannel} reasoning channel, which its request body has no field for`;
}

/** The reasoning candidates of one turn on `api`: the resolved reasoning the ask demanded, then an off fallback where
 *  the model's reasoning is not mandatory and the route spells an off this turn would not otherwise send. Only a
 *  conflict row that yields reasoning may choose the fallback. A route whose stated channel its api's body cannot hold
 *  refuses the turn by name. */
export function planReasoning<A extends ChatApi>(
  api: A,
  connection: Resolved,
  generation: GenerationCapability,
  ask: ReasoningAsk,
): Proposal<ReasoningOption<A>, ReasoningTrait> {
  const base = {
    connection,
    generation,
    carry: ask.knobs.carryReasoning,
    displayAsked: ask.params.thinkingDisplay !== undefined,
    effortAsked: statesEffort(ask.params),
  };
  const demanded = spellCandidate(api, "demanded", {
    ...base,
    resolved: ask.knobs.reasoning,
    templateThinking: templateThinkingFor(ask.params, generation, ask.terminalToolsAttached, ask.posture),
  });
  if (demanded === undefined) {
    return { ok: false, reasons: [channelRefusal(connection)] };
  }
  if (generation.reasoning.mandatory === true || demanded.trait === "off") {
    return { ok: true, candidates: [demanded] };
  }
  const fallback = spellCandidate(api, "fallback", { ...base, resolved: offReasoning(generation, true), templateThinking: false });
  return { ok: true, candidates: fallback?.trait === "off" ? [demanded, fallback] : [demanded] };
}

/** The demanded reasoning spelling alone, for a route whose turn composes no other axis with it: the agent-sdk mounts
 *  its tools as a server it drives, has no prefill, and no conflict row names it. A route whose channel its api cannot
 *  hold throws the planner's refusal. */
export function demandedReasoningOf<A extends ChatApi>(
  api: A,
  connection: Resolved,
  generation: GenerationCapability,
  ask: ReasoningAsk,
): Candidate<ReasoningOption<A>, ReasoningTrait> {
  const planned = planReasoning(api, connection, generation, ask);
  if (!planned.ok) {
    throw new ProviderError({
      kind: "uncomposable",
      retryable: false,
      message: quotedText(planned.reasons.join("; "), resolvedScrubSet(connection)),
      model: connection.model,
    });
  }
  return planned.candidates[0];
}
