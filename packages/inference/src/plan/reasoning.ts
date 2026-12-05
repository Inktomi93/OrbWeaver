// The reasoning planner: the one home for what a turn's thinking resolves to and how each route spells it. The policy
// half (the effort default, the posture's intent, the mandatory clamp, the budget fit, the carry resolution) reads
// only the folded capability. The spelling half is one speller per chat api in a mapped table: every api belongs to one
// wire, and the one wire with two spells each differently, so a new api fails `tsc` until it has one. A turn's
// candidates are the resolved reasoning the ask demanded and, where the route can turn thinking off per turn, an off
// fallback that only a conflict row in `compose.ts` may choose. Backends emit the chosen spelling and spell nothing of
// their own; `effortWordOf` reads back what they emitted.

import type { ChatApi, EffortLevel, GenerationCapability, Range, ResolvedWarning, Wire } from "@orb/contracts/inference";
import {
  bindsThinkingToPrefix,
  EFFORT_LEVELS,
  REASONING_OFF_DEFAULT,
  reasoningOffModeOf,
  reasoningReplayOf,
  survivesPrefixEdit,
  WARNING_CODE,
  WIRES_ADDING_THINKING_BUDGET,
  WIRES_REQUIRING_OUTPUT_CAP,
} from "@orb/contracts/inference";
import type { CarryReasoning, UserIntent } from "@orb/contracts/preset";
import { CARRY_REASONING_DEFAULT, QUALITY_EFFORT } from "@orb/contracts/preset";
import type {
  AgentSdkReasoningSpelling,
  AgentSdkThinking,
  AnthropicEffort,
  AnthropicThinking,
  Candidate,
  Candidates,
  CandidateTag,
  ChatCompletionsReasoningSpelling,
  GoogleReasoningSpelling,
  NativeThinkPlan,
  OpenRouterReasoningBlock,
  ReasoningOption,
  ReasoningSpellingOf,
  ReasoningTrait,
  ReasoningWord,
} from "../contract/compose.ts";
import { ANTHROPIC_EFFORTS, EFFORT_OFF, GOOGLE_THINKING_LEVEL, OPENROUTER_BUDGET_KEY } from "../contract/compose.ts";
import type { ResolvedChatKnobs, ResolvedReasoning } from "../contract/resolve.ts";
import { ADAPTIVE_DEFAULT_EFFORT } from "../contract/resolve.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { ChatPosture } from "../contract/side-gen.ts";
import { CHAT_BODY_KEY } from "../contract/wire-vocabulary.ts";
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

// Effort-default precedence: explicit user > quality-derived > the house default for a model that supports
// adaptive thinking > the catalog-advertised default for any other model (OpenAI/Gemini reasoning on OpenRouter)
// > none. The house default keys on the adaptive capability alone, never on a model family, so it is the same on
// every route; the advertised default never fills an off-by-default model.
export function effectiveEffort(params: UserIntent, capability: GenerationCapability): UserIntent["effort"] {
  if (params.effort !== undefined) {
    return params.effort;
  }
  if (params.quality !== undefined) {
    return QUALITY_EFFORT[params.quality];
  }
  const r = capability.reasoning;
  if (r.mode === "adaptive") {
    return ADAPTIVE_DEFAULT_EFFORT;
  }
  return r.defaultEnabled === false ? undefined : r.defaultEffort;
}

// The lowest-effort member of the model's list by the canonical `EFFORT_LEVELS` order (OR reports
// `supportedEfforts` HIGHEST-first, so array position ≠ severity).
function lowestEffort(levels: readonly EffortLevel[] | undefined): EffortLevel {
  const pool = levels !== undefined && levels.length > 0 ? levels : EFFORT_LEVELS;
  return pool.toSorted((a, b) => EFFORT_LEVELS.indexOf(a) - EFFORT_LEVELS.indexOf(b))[0] ?? EFFORT_LEVELS[0];
}

function resolveEffort(effort: UserIntent["effort"], levels: readonly EffortLevel[] | undefined, warnings: ResolvedWarning[]): EffortLevel | undefined {
  if (effort === undefined || effort === EFFORT_OFF) {
    return;
  }
  if (levels !== undefined && !levels.includes(effort)) {
    const listed = levels.length === 0 ? "this model's thinking is on or off, at no level" : `model lists ${levels.join(", ")}`;
    warnings.push({ code: "effort_dropped", message: `effort "${effort}" ignored: ${listed}` });
    return;
  }
  return effort;
}

// The least budget an effort level derives: Anthropic's documented thinking minimum. A range whose own minimum is
// near zero (gemini-2.5-flash takes 1) would otherwise derive a few dozen tokens for `low`, which thinks nothing.
const DERIVED_BUDGET_FLOOR = 1024;

/** The budget an effort level asks for when the caller set none: a geometric step through the model's range by
 *  the level's place in `EFFORT_LEVELS`, so each level roughly doubles the one below and `max` is the range top.
 *  A linear step would still hand `low` a third of a 63k range; geometric keeps the low levels near the floor.
 *  The step starts at the range minimum or {@link DERIVED_BUDGET_FLOOR}, whichever is higher. */
export function budgetForEffort(effort: UserIntent["effort"], range: Range): number {
  const index = effort === undefined || effort === EFFORT_OFF ? EFFORT_LEVELS.length - 1 : EFFORT_LEVELS.indexOf(effort);
  const fraction = (index + 1) / EFFORT_LEVELS.length;
  const base = Math.min(Math.max(range.min, DERIVED_BUDGET_FLOOR), range.max);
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

function clampBudgetToOutput(budgetTokens: number, maxOutputTokens: number | undefined, range: Range | undefined, warnings: ResolvedWarning[]): number {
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
    code: "reasoning_budget_clamped",
    message: `reasoning budget ${budgetTokens} exceeds the output cap ${maxOutputTokens}: clamped to ${clamped} to keep ~${MIN_VISIBLE_OUTPUT_RESERVE} tokens for the visible output`,
  });
  return clamped;
}

function resolveDisplay(
  wanted: UserIntent["thinkingDisplay"],
  modes: ResolvedReasoning["display"][] | undefined,
  warnings: ResolvedWarning[],
): ResolvedReasoning["display"] {
  if (wanted === undefined) {
    return;
  }
  if (modes?.includes(wanted) !== true) {
    warnings.push({ code: "display_dropped", message: `thinkingDisplay "${wanted}" ignored: model does not support it` });
    return;
  }
  return wanted;
}

/** THE ADAPTIVE DISPLAY DEFAULT. On the direct wire, `claude-opus-5` with
 *  `thinking: {type:"adaptive"}` and NO `display` streams ZERO reasoning characters while still billing
 *  reasoning tokens; the same call with `display: "summarized"` streams 67. Absent is therefore not "the
 *  model's choice", it is "no trace at all" — so an adaptive model that ADVERTISES the summarized mode gets
 *  it unless the user picked something else. Budget/effort modes are untouched (the knob is Anthropic's
 *  adaptive-thinking control), and it is inert on the openrouter route: that transport spells no display,
 *  and OR sets `display: summarized` upstream by itself (measured via `debug.echo_upstream_body`). */
const DEFAULT_ADAPTIVE_DISPLAY = "summarized";

function defaultDisplay(r: GenerationCapability["reasoning"]): ResolvedReasoning["display"] {
  return r.mode === "adaptive" && r.displayModes?.includes(DEFAULT_ADAPTIVE_DISPLAY) === true ? DEFAULT_ADAPTIVE_DISPLAY : undefined;
}

// Mandatory-reasoning clamp: a model whose descriptor says `mandatory` rejects `effort:'none'` at the wire, so a
// CHOSEN off clamps up. An unset effort is left unset: the wire then sends no field and the model uses its default.
function clampMandatoryEffort(r: GenerationCapability["reasoning"], effort: UserIntent["effort"], warnings: ResolvedWarning[]): UserIntent["effort"] {
  if (r.mandatory !== true || effort !== EFFORT_OFF) {
    return effort;
  }
  // A model whose thinking is on or off at no level has no level to clamp to: the off is not sent, so it thinks as it
  // always does.
  if (r.effortLevels?.length === 0) {
    warnings.push({ code: "reasoning_mandatory_clamp", message: `reasoning is mandatory on this model: effort "${effort}" ignored, it thinks by default` });
    return;
  }
  const lowest = lowestEffort(r.effortLevels);
  warnings.push({
    appliedEffort: lowest,
    code: "reasoning_mandatory_clamp",
    message: `reasoning is mandatory on this model: clamped effort "${effort}" up to the lowest supported "${lowest}"`,
  });
  return lowest;
}

/** THE ON/OFF DECISION, before any budget/display/effort spelling, over the effort that survived the mandatory
 *  clamp. Two facts, one derivation, so the halves that read them cannot drift:
 *   - `enabled`: the wire spells reasoning ON at a level (an effort resolved). Unset is not enabled: the wire
 *     then sends no reasoning field.
 *   - `on`: reasoning RUNS this turn — THE one home for that question (§8.8's carry coherence rule reads it).
 *     The model can reason and the caller did not choose off; an unset effort runs at the model's own default,
 *     which is on unless the model advertises reasoning off by default.
 *  The clamp's warning goes to the caller's sink, so the funnel emits it once (from {@link resolveReasoning})
 *  and the carry-only reader passes a throwaway. */
function reasoningEnabledFor(
  params: UserIntent,
  capability: GenerationCapability,
  warnings: ResolvedWarning[],
): { enabled: boolean; on: boolean; effort: UserIntent["effort"] } {
  const r = capability.reasoning;
  const effort = clampMandatoryEffort(r, effectiveEffort(params, capability), warnings);
  const defaultOff = effort === undefined && r.mandatory !== true && r.defaultEnabled === false;
  return { enabled: r.enabled && effort !== undefined && effort !== EFFORT_OFF, on: r.enabled && effort !== EFFORT_OFF && !defaultOff, effort };
}

/** THE TEMPLATE THINKING STATE — what a chat template's own thinking switch is told this turn, on a row that
 *  has one (`features.thinkingOff`: the template kwargs, or the effort field's off word). `true`/`false` when the
 *  preset chose (after the mandatory clamp); with the preset unset, `false` on a turn that attaches terminal
 *  tools, because a folded turn needs prose and state in one completion and a template that thinks answers with
 *  the calls alone, unless the model's reasoning is mandatory, which is never told off; otherwise `undefined`,
 *  and the server's own default stands as it always has. A side-generation posture always chooses. */
function templateThinkingFor(
  params: UserIntent,
  capability: GenerationCapability,
  terminalToolsAttached: boolean,
  posture: ChatPosture = "chat",
): boolean | undefined {
  const intent = postureIntent(params, capability, posture, []);
  const presetChose = intent.effort !== undefined || intent.quality !== undefined || intent.thinkingBudgetTokens !== undefined;
  if (presetChose) {
    const { enabled, effort } = reasoningEnabledFor(intent, capability, []);
    if (enabled) {
      return true;
    }
    if (effort === EFFORT_OFF) {
      return false;
    }
  }
  return terminalToolsAttached && capability.reasoning.mandatory !== true ? false : undefined;
}

/** THE CARRY RESOLUTION (§8.8) — the ONE home for "how much of the model's own prior thinking rides back".
 *  Read by the funnel (which folds the drop warning onto the turn) AND, with a throwaway sink, by the chat
 *  engine, which must know the rung BEFORE the first leg: the `conversation` materialization happens at the
 *  history-build seam, upstream of any wire call.
 *
 *  Two gates, both dropping to `off` with the ordinary `sampling_knob_dropped` warning rather than greying a
 *  control the user cannot reason about (§8.7-3):
 *   1. The turn can return reasoning or signed between-tools progress. Progress-only mode keeps at most the
 *      current tool chain because its thinking object forbids prefix-mismatch recovery.
 *   2. CAPABILITY: `reasoning.replay: "none"` means the wire refuses replayed thinking outright.
 *  Then one clamp, with `carry_reasoning_downgraded`: `conversation` on a prefix-bound model runs as `tool-chain`
 *  on a route where a prefix edit could fail the turn. Inside one turn's tool loop the prefix does not change.
 *  The `text` rung needs no arm here: the parts carry their prose either way, and a wire that round-trips no
 *  provenance simply receives a part whose `meta` its converter ignores. */
export function resolveCarryReasoning(params: UserIntent, capability: GenerationCapability, warnings: ResolvedWarning[]): CarryReasoning {
  const wanted = params.carryReasoning ?? CARRY_REASONING_DEFAULT;
  if (wanted === "off") {
    return "off";
  }
  // The engine hands in the preset's raw params; the chat posture's intent is what the turn runs.
  const on = reasoningEnabledFor(postureIntent(params, capability, "chat", []), capability, []).on;
  const progressOnly = !on && reasoningOffModeOf(capability) === "between-tools";
  if (!(on || progressOnly)) {
    warnings.push({ code: "sampling_knob_dropped", knob: "carryReasoning", message: CARRY_NEEDS_REASONING_WARNING });
    return "off";
  }
  if (reasoningReplayOf(capability) === "none") {
    warnings.push({ code: "sampling_knob_dropped", knob: "carryReasoning", message: CARRY_UNSUPPORTED_WARNING });
    return "off";
  }
  if (wanted === "conversation" && progressOnly) {
    warnings.push({
      code: "carry_reasoning_downgraded",
      knob: "carryReasoning",
      message: "Conversation carry was limited to the current tool chain. The between-tools mode cannot recover a signed progress block after a prefix edit.",
    });
    return "tool-chain";
  }
  if (wanted === "conversation" && bindsThinkingToPrefix(capability) && !survivesPrefixEdit(capability)) {
    warnings.push({ code: "carry_reasoning_downgraded", knob: "carryReasoning", message: CARRY_PREFIX_WARNING });
    return "tool-chain";
  }
  return wanted;
}

/** THE POSTURE'S INTENT — the reasoning a turn asks for once its posture has spoken. An explicit effort or quality
 *  stands as given. A budget with no effort is a choice to reason at that budget (a chat turn on an adaptive model
 *  keeps the house default effort instead, with the budget dropped loudly). Otherwise a side-generation call runs
 *  reasoning OFF (a summary is not worth thinking tokens), through the same mandatory clamp a chat turn takes: a
 *  model whose reasoning is mandatory runs at its least effort or budget with `reasoning_mandatory_clamp`, never a
 *  bare off it would refuse. A chat turn with nothing set keeps the model's default. */
export function postureIntent(params: UserIntent, capability: GenerationCapability, posture: ChatPosture, warnings: ResolvedWarning[]): UserIntent {
  const r = capability.reasoning;
  const explicitOff = params.effort === EFFORT_OFF;
  const choseLevel = (params.effort !== undefined && !explicitOff) || params.quality !== undefined;
  // A side-generation `none` alone is the task posture's floor; beside a budget it is the role preset's own off.
  if (choseLevel || (explicitOff && (posture === "chat" || params.thinkingBudgetTokens !== undefined))) {
    return params;
  }
  if (params.thinkingBudgetTokens !== undefined) {
    return posture === "chat" && r.mode === "adaptive" ? params : { ...params, ...budgetIntent(capability, params.thinkingBudgetTokens, warnings) };
  }
  if (posture === "chat") {
    return params;
  }
  return {
    ...params,
    effort: EFFORT_OFF,
    ...(r.mode === "budget" && r.mandatory === true && r.budgetRange !== undefined ? { thinkingBudgetTokens: r.budgetRange.min } : {}),
  };
}

/** The thinking room for an effort level on a model that states no budget range: Anthropic's documented budget
 *  range, which the effort ladder maps onto the same way a budget model's own range does. */
export const REASONING_ALLOWANCE_RANGE: Range = { min: 1024, max: 32_000 };
/** An effort-mode model that names no default effort reasons at a level the wire does not say: size for high. */
export const UNSTATED_ALLOWANCE_EFFORT: EffortLevel = "high";

// The lowest effort level whose share of `range` covers `budget`, so the room an effort wire leaves is never
// smaller than the budget the user asked for; the model's top level when none does.
function effortForBudget(budget: number, levels: readonly EffortLevel[] | undefined, range: Range): EffortLevel {
  const pool = (levels !== undefined && levels.length > 0 ? levels : EFFORT_LEVELS).toSorted((a, b) => EFFORT_LEVELS.indexOf(a) - EFFORT_LEVELS.indexOf(b));
  return pool.find((level) => budgetForEffort(level, range) >= budget) ?? pool.at(-1) ?? EFFORT_LEVELS[0];
}

// A budget with no effort: a budget-mode model runs it as given; a model that reasons by effort runs the level that
// covers it, and says so here, so the budget leaves the intent and the reasoning fold does not drop it a second time.
function budgetIntent(capability: GenerationCapability, budget: number, warnings: ResolvedWarning[]): UserIntent {
  const r = capability.reasoning;
  const level = effortForBudget(budget, r.effortLevels, r.budgetRange ?? REASONING_ALLOWANCE_RANGE);
  if (r.mode === "budget") {
    return { effort: level, thinkingBudgetTokens: budget };
  }
  if (r.enabled) {
    const message = `reasoning budget ${budget} ran as effort "${level}": this model reasons by effort level and takes no token budget`;
    warnings.push(
      r.mode === "adaptive" ? { code: "adaptive_budget_dropped", message } : { code: "sampling_knob_dropped", knob: "thinkingBudgetTokens", message },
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
}

/** The sizing of one turn: its visible cap and the model's, the posture, and what the wire does with a budget. */
export function outputSizingOf(visible: number | undefined, modelMax: number, posture: ChatPosture, wire: Wire | undefined): OutputSizing {
  return {
    visible,
    modelMax,
    grows: posture === "side-gen",
    adds: wire !== undefined && WIRES_ADDING_THINKING_BUDGET.has(wire),
    requires: wire !== undefined && WIRES_REQUIRING_OUTPUT_CAP.has(wire),
  };
}

/** A budget beside the visible cap takes what the model's own cap leaves beside the visible answer. Where that is
 *  less than the least the model thinks with, it takes part of the visible cap, never below
 *  {@link visibleReserve}: the budget shrinks before the visible reply does. The model refuses a budget under its
 *  range minimum, so where even that minimum does not fit beside the reserve, the minimum runs and the visible
 *  reply gives way. */
function fitBudgetBeside(budgetTokens: number, sizing: OutputSizing, range: Range | undefined, warnings: ResolvedWarning[]): number {
  const visible = sizing.visible ?? 0;
  const least = range?.min ?? DERIVED_BUDGET_FLOOR;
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
  const beside = fromCeiling ? `the visible reserve ${sizing.modelMax - room}` : `the visible cap ${visible}`;
  warnings.push({
    appliedBudget: applied,
    code: "reasoning_budget_clamped",
    message:
      applied > room
        ? `reasoning budget ${budgetTokens} does not fit beside ${beside} within the model's ${sizing.modelMax}: runs at the model's least budget ${applied}, and the visible reply shrinks to fit`
        : `reasoning budget ${budgetTokens} does not fit beside ${beside} within the model's ${sizing.modelMax}: clamped to ${applied}`,
  });
  return applied;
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

/** The reasoning a turn resolves to, over the posture's intent. A side-generation call reads only its reply text, so
 *  it asks for no reasoning display. */
export function resolveReasoning(params: UserIntent, capability: GenerationCapability, sizing: OutputSizing, warnings: ResolvedWarning[]): ResolvedReasoning {
  const r = capability.reasoning;
  const { enabled, effort } = reasoningEnabledFor(params, capability, warnings);
  if (!enabled) {
    return offReasoning(capability, effort === EFFORT_OFF);
  }
  const display = sizing.grows ? undefined : (resolveDisplay(params.thinkingDisplay, r.displayModes, warnings) ?? defaultDisplay(r));
  const displayPart = display !== undefined ? { display } : {};
  if (r.mode === "budget") {
    const rawBudget = resolveBudget(params.thinkingBudgetTokens, r.budgetRange, effort);
    const fitted = (budget: number): number =>
      sizing.grows || sizing.adds
        ? fitBudgetBeside(budget, sizing, r.budgetRange, warnings)
        : clampBudgetToOutput(budget, sizing.visible, r.budgetRange, warnings);
    const budgetTokens = rawBudget !== undefined ? fitted(rawBudget) : undefined;
    return { mode: r.mode, enabled, ...(budgetTokens !== undefined ? { budgetTokens } : {}), ...displayPart };
  }
  // D41: every budget-less mode drops a budget LOUDLY, adaptive and effort alike.
  if (params.thinkingBudgetTokens !== undefined) {
    warnings.push(
      r.mode === "adaptive"
        ? { code: "adaptive_budget_dropped", message: ADAPTIVE_BUDGET_WARNING }
        : { code: "sampling_knob_dropped", knob: "thinkingBudgetTokens", message: EFFORT_BUDGET_WARNING },
    );
  }
  const resolvedEffort = resolveEffort(effort, r.effortLevels, warnings);
  return { mode: r.mode, enabled, ...(resolvedEffort !== undefined ? { effort: resolvedEffort } : {}), ...displayPart };
}

// ── the api spellings ──────────────────────────────────────────────────────────────────────────────────────────

/** What a speller reads: the decision, the template state, the carry rung and the route. */
interface SpellArgs {
  readonly connection: Resolved;
  readonly generation: GenerationCapability;
  readonly resolved: ResolvedReasoning;
  readonly templateThinking: boolean | undefined;
  readonly carry: CarryReasoning;
  readonly warnings: ResolvedWarning[];
}

/** The spelling and what the wire is told by it. */
interface Spelled<A extends ChatApi> {
  readonly spelling: ReasoningSpellingOf[A];
  readonly trait: ReasoningTrait;
}

function traitOf(resolved: ResolvedReasoning): ReasoningTrait {
  if (resolved.enabled) {
    return resolved.mode === "budget" ? "manual-budget" : "on";
  }
  return resolved.offChosen === true ? "off" : "unsent";
}

/** The V4 vocabulary: our `max` rides as `xhigh` unless the row declares the wire spells `max` itself
 *  (`features.effortMaxLiteral`; DeepSeek's `reasoning_effort` takes it, measured 2026-11-16). */
function wireEffortOf(effort: EffortLevel, maxLiteral: boolean): EffortLevel {
  return effort === "max" && !maxLiteral ? "xhigh" : effort;
}

const ENABLE_THINKING_KWARG = "enable_thinking";
const PRESERVE_REASONING_KWARG = "preserve_reasoning";
const THINKING_SWITCH_NONE = "none";
const EFFORT_WORD_SWITCH = "reasoning_effort";
const OPENROUTER_DIALECT = "openrouter";
const OLLAMA_NATIVE = "ollama";
const EFFORT_UNSENT = "effort ignored: this endpoint's row spells no reasoning-effort field";
const BUDGET_UNSENT = "thinkingBudgetTokens ignored: this endpoint's row spells no reasoning-budget field";
const MANDATORY_REPLAY_WARNING = "reasoning is mandatory on this endpoint: the turn ran at the model's own effort";

/** OpenRouter's `reasoning` block. An off is `effort: "none"`, which OpenRouter forwards as the model's off; an unset
 *  effort sends no block, so the model runs at its own default rather than a hidden off.
 *
 *  THE `max` FOOTGUN: an adaptive row's block carries `effort: "max"` though the installed provider's typed effort
 *  union has no `max` member (`@openrouter/ai-sdk-provider@3.1.0`). It reaches the wire because the block travels as
 *  `providerOptions.openrouter`, spread into the body unvalidated, so only a pinned wire case can hold it. It rides
 *  verbatim only where it was measured: on the adaptive (Claude) rows OpenRouter forwards it upstream as
 *  `output_config.effort: "max"` (gen-1790144375-ED228ncR3pymYMrZ25L3). Every other model keeps the V4 mapping
 *  (`max` → `xhigh`), because a catalog with no allowlist folds to every level and cannot prove the upstream takes
 *  `max`. */
function openRouterBlock(resolved: ResolvedReasoning): OpenRouterReasoningBlock | undefined {
  if (!resolved.enabled) {
    return resolved.offChosen === true ? { effort: EFFORT_OFF } : undefined;
  }
  if (resolved.budgetTokens !== undefined) {
    return { [OPENROUTER_BUDGET_KEY]: resolved.budgetTokens };
  }
  if (resolved.effort === undefined) {
    return { effort: "high" };
  }
  return { effort: resolved.mode === "adaptive" ? resolved.effort : wireEffortOf(resolved.effort, false) };
}

/** The `reasoning_effort` word. A chosen off is `none`, except on a row whose thinking switch is the template kwarg:
 *  there the kwarg is the off, and `none` beside it would contradict it. A row whose switch IS the effort word sends
 *  `none` whenever the template must not think. An unset effort sends nothing, so the model reasons at its own default. */
function effortWord(args: SpellArgs): ReasoningWord | undefined {
  const { features } = args.connection;
  if (args.templateThinking === false && features.thinkingOff === EFFORT_WORD_SWITCH) {
    return EFFORT_OFF;
  }
  if (args.resolved.enabled) {
    return args.resolved.effort === undefined ? undefined : wireEffortOf(args.resolved.effort, features.effortMaxLiteral === true);
  }
  if (args.templateThinking === false && features.thinkingOff === CHAT_BODY_KEY.chatTemplateKwargs) {
    return;
  }
  return args.resolved.offChosen === true ? EFFORT_OFF : undefined;
}

/** The word, where the row spells `reasoning_effort`; a level the row cannot spell is named. */
function compatibleWord(args: SpellArgs): ReasoningWord | undefined {
  const spellsEffort = args.connection.features.effort === EFFORT_WORD_SWITCH;
  if (args.resolved.enabled && args.resolved.effort !== undefined && !spellsEffort) {
    args.warnings.push({ code: "effort_dropped", message: EFFORT_UNSENT });
  }
  return spellsEffort ? effortWord(args) : undefined;
}

/** The thinking budget under the row's own body field, or a warning and nothing where the row names none. */
function budgetBody(args: SpellArgs): Readonly<Record<string, number>> {
  const budget = args.resolved.enabled ? args.resolved.budgetTokens : undefined;
  if (budget === undefined) {
    return {};
  }
  const field = args.connection.features.reasoningBudgetField;
  if (field === undefined) {
    args.warnings.push({ code: "sampling_knob_dropped", knob: "thinkingBudgetTokens", message: BUDGET_UNSENT });
    return {};
  }
  return { [field]: budget };
}

/** Ollama's `think`: the resolved level where the model names it (so `max` stays `max`, never the OpenAI route's
 *  `xhigh`); a model that names no level takes `true`, which runs no particular level, and the turn is told. An
 *  on/off-only model switched on with no word takes `true`. */
function nativeThinkOf(args: SpellArgs): NativeThinkPlan | undefined {
  if (args.connection.features.nativeChat !== OLLAMA_NATIVE) {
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
  return {
    bare,
    leveled: {
      value: true,
      warning: { code: "effort_dropped", message: `effort "${effort}" sent as on: Ollama states no thinking level for this model, so it runs its own` },
    },
  };
}

// What a word tells the wire: `none` is an off, a level is on, no word leaves the model's default.
function wordTrait(word: ReasoningWord | undefined, resolved: ResolvedReasoning): ReasoningTrait {
  if (word === EFFORT_OFF) {
    return "off";
  }
  const budgeted = resolved.enabled && resolved.mode === "budget";
  if (word === undefined) {
    return budgeted ? "manual-budget" : "unsent";
  }
  return budgeted ? "manual-budget" : "on";
}

/** `/chat/completions`: OpenRouter's nested block on the openrouter dialect, else the compatible transport's word,
 *  budget field and template switches. An OpenRouter off may meet a mandatory-reasoning endpoint, so it names the one
 *  replay without the block. */
function chatCompletionsSpelling(args: SpellArgs): Spelled<"chat-completions"> {
  if (args.connection.dialect === OPENROUTER_DIALECT) {
    const block = openRouterBlock(args.resolved);
    const replay =
      args.resolved.offChosen === true ? { warning: { code: "reasoning_mandatory_clamp", message: MANDATORY_REPLAY_WARNING } as const } : undefined;
    return { spelling: { channel: "openrouter", block, replay }, trait: traitOf(args.resolved) };
  }
  const word = compatibleWord(args);
  const templateOff = word === undefined && args.templateThinking === false && args.connection.features.thinkingOff === CHAT_BODY_KEY.chatTemplateKwargs;
  const spelling: ChatCompletionsReasoningSpelling = {
    channel: "compatible",
    word,
    budgetBody: budgetBody(args),
    templateOff,
    templateThinking: args.templateThinking,
    ...templateSwitches(args),
    nativeThink: nativeThinkOf(args),
  };
  return { spelling, trait: templateOff || args.templateThinking === false ? "off" : wordTrait(word, args.resolved) };
}

/** The template switches a compatible turn writes, beside the user's own body and never over a key it decides.
 *  - The thinking switch rides on a row whose switch is the template kwarg.
 *  - A carry rung of off tells the template not to replay prior thinking (llama.cpp `common/chat.cpp` reads
 *    `preserve_reasoning` per request), only on a turn that already sends the thinking switch, so a proxy that refuses
 *    `chat_template_kwargs` never starts seeing the key.
 *  - A turn the template must not think on also sends the row's reasoning budget at 0, because some templates keep
 *    reasoning under a JSON-schema response format with the thinking switch alone. A budget of 0 would cancel a
 *    thinking-on the user's own body set, so their switch leaves the budget alone. */
function templateSwitches(args: SpellArgs): Pick<ChatCompletionsReasoningSpelling & { readonly channel: "compatible" }, "templateKwargs" | "budgetOff"> {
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
  const switchNamed = features.thinkingOff !== undefined && features.thinkingOff !== THINKING_SWITCH_NONE;
  const budgetOff =
    args.templateThinking === false && field !== undefined && switchNamed && !userOwnedBodyKeys(args.connection).has(field) && !userThinking
      ? field
      : undefined;
  return { templateKwargs, budgetOff };
}

/** `/responses`: the word alone; the row's thinking-budget field has no Responses body arm. */
function responsesSpelling(args: SpellArgs): Spelled<"responses"> {
  const word = compatibleWord(args);
  for (const field of Object.keys(budgetBody(args))) {
    args.warnings.push({
      code: "sampling_knob_dropped",
      knob: "thinkingBudgetTokens",
      message: `thinkingBudgetTokens ignored: the /responses route has no ${field} field`,
    });
  }
  return { spelling: { word }, trait: wordTrait(word, args.resolved) };
}

/** The off `thinking` block per the model's off mode. `between_tools` takes no other thinking field: a `display`
 *  or `block_binding` beside it is a 400. */
export const ANTHROPIC_OFF_THINKING = {
  disabled: { type: "disabled" },
  "between-tools": { type: "between_tools" },
} as const satisfies Readonly<Record<NonNullable<ResolvedReasoning["offMode"]>, AnthropicThinking>>;

function anthropicEffortOf(effort: EffortLevel | undefined, warnings: ResolvedWarning[]): AnthropicEffort | undefined {
  if (effort === undefined) {
    return;
  }
  const found = ANTHROPIC_EFFORTS.find((word) => word === effort);
  if (found === undefined) {
    warnings.push({ code: "effort_dropped", message: `turn effort "${effort}" ignored: the anthropic wire spells low | medium | high | xhigh | max` });
  }
  return found;
}

/** The Messages API `thinking` block and effort. Preserved thinking: on a prefix-bound model a replayed thinking
 *  block whose earlier prefix changed is a 400 unless the request asks the API to drop it. Every carry rung replays
 *  thinking, so every rung asks. The SDK spells `block_binding` and adds its beta. The API also takes the field beside
 *  `enabled` thinking, but the SDK's `enabled` and `disabled` arms have no `blockBinding` and strip it, so it rides
 *  only beside adaptive thinking. */
function anthropicSpelling(args: SpellArgs): Spelled<"anthropic-messages"> {
  const { resolved } = args;
  if (!resolved.enabled) {
    return { spelling: { thinking: ANTHROPIC_OFF_THINKING[resolved.offMode ?? REASONING_OFF_DEFAULT], effort: undefined }, trait: "off" };
  }
  if (resolved.mode === "budget") {
    const thinking: AnthropicThinking = { type: "enabled", ...(resolved.budgetTokens !== undefined ? { budgetTokens: resolved.budgetTokens } : {}) };
    return { spelling: { thinking, effort: undefined }, trait: "manual-budget" };
  }
  const binding = args.carry !== "off" && bindsThinkingToPrefix(args.generation) ? { blockBinding: { prefixMismatchBehavior: "drop_block" } as const } : {};
  const thinking: AnthropicThinking = { type: "adaptive", ...(resolved.display !== undefined ? { display: resolved.display } : {}), ...binding };
  return { spelling: { thinking, effort: anthropicEffortOf(resolved.effort, args.warnings) }, trait: "on" };
}

/** Google's `thinkingConfig`: an explicit off is a zero budget; a budget model takes its budget (`-1` lets the model
 *  choose); a level model takes its level. */
function googleSpelling(args: SpellArgs): Spelled<"google-generative-ai"> {
  const { resolved } = args;
  const spell = (thinkingConfig: GoogleReasoningSpelling["thinkingConfig"]): GoogleReasoningSpelling => ({ thinkingConfig });
  if (resolved.mode === "none" || !resolved.enabled) {
    return resolved.offChosen === true ? { spelling: spell({ thinkingBudget: 0 }), trait: "off" } : { spelling: spell(undefined), trait: "unsent" };
  }
  if (resolved.mode === "budget") {
    return { spelling: spell({ includeThoughts: true, thinkingBudget: resolved.budgetTokens ?? -1 }), trait: "manual-budget" };
  }
  const effort = resolved.effort;
  if (effort === undefined) {
    return { spelling: spell({ includeThoughts: true }), trait: "on" };
  }
  const thinkingLevel = GOOGLE_THINKING_LEVEL[effort];
  if (thinkingLevel !== effort) {
    args.warnings.push({
      code: WARNING_CODE.effortDropped,
      message: `turn effort "${effort}" sent as "${thinkingLevel}": Gemini thinks at minimal | low | medium | high`,
    });
  }
  return { spelling: spell({ includeThoughts: true, thinkingLevel }), trait: "on" };
}

// The Agent SDK's effort vocabulary: `minimal` rides as `low`.
function agentSdkEffortOf(effort: EffortLevel | undefined): AnthropicEffort | undefined {
  return effort === "minimal" ? "low" : effort;
}

/** The Agent SDK's `thinking`, effort and runtime switch. */
function agentSdkSpelling(args: SpellArgs): Spelled<"agent-sdk"> {
  const { resolved } = args;
  if (!resolved.enabled) {
    return { spelling: { thinking: { type: "disabled" }, effort: undefined, disableThinking: undefined }, trait: "off" };
  }
  const { display } = resolved;
  if (display === "updates") {
    args.warnings.push({ code: "display_dropped", message: "The Agent SDK cannot select the progress-updates display." });
  }
  const displayPart = display === undefined || display === "updates" ? {} : { display };
  let thinking: AgentSdkThinking;
  if (resolved.mode === "adaptive") {
    thinking = { type: "adaptive", ...displayPart };
  } else if (resolved.mode === "budget") {
    thinking = { type: "enabled", ...(resolved.budgetTokens !== undefined ? { budgetTokens: resolved.budgetTokens } : {}), ...displayPart };
  } else {
    thinking = { type: "enabled", ...displayPart };
  }
  const spelling: AgentSdkReasoningSpelling = { thinking, effort: agentSdkEffortOf(resolved.effort), disableThinking: false };
  return { spelling, trait: traitOf(resolved) };
}

/** One speller per chat api. A mapped table, so a new api fails `tsc` here until it has one. */
const REASONING_SPELLERS: { readonly [A in ChatApi]: (args: SpellArgs) => Spelled<A> } = {
  "chat-completions": chatCompletionsSpelling,
  responses: responsesSpelling,
  "anthropic-messages": anthropicSpelling,
  "google-generative-ai": googleSpelling,
  "agent-sdk": agentSdkSpelling,
};

/** What the reasoning planner reads beyond the route: the funnel's resolved knobs and the turn's own posture. */
export interface ReasoningAsk {
  readonly params: UserIntent;
  readonly posture: ChatPosture;
  readonly terminalToolsAttached: boolean;
  readonly knobs: ResolvedChatKnobs;
}

function spellCandidate<A extends ChatApi, T extends CandidateTag>(
  api: A,
  tag: T,
  args: Omit<SpellArgs, "warnings">,
): Candidate<ReasoningOption<A>, ReasoningTrait> & { readonly tag: T } {
  const warnings: ResolvedWarning[] = [];
  const spelled = REASONING_SPELLERS[api]({ ...args, warnings });
  return { tag, option: { resolved: args.resolved, spelling: spelled.spelling }, trait: spelled.trait, warnings };
}

/** The reasoning candidates of one turn on `api`: the resolved reasoning the ask demanded, then an off fallback where
 *  the model's reasoning is not mandatory and the route spells an off this turn would not otherwise send. Only a
 *  conflict row that yields reasoning may choose the fallback. */
export function planReasoning<A extends ChatApi>(
  api: A,
  connection: Resolved,
  generation: GenerationCapability,
  ask: ReasoningAsk,
): Candidates<ReasoningOption<A>, ReasoningTrait> {
  const base = { connection, generation, carry: ask.knobs.carryReasoning };
  const demanded = spellCandidate(api, "demanded", {
    ...base,
    resolved: ask.knobs.reasoning,
    templateThinking: templateThinkingFor(ask.params, generation, ask.terminalToolsAttached, ask.posture),
  });
  if (generation.reasoning.mandatory === true || demanded.trait === "off") {
    return [demanded];
  }
  const fallback = spellCandidate(api, "fallback", { ...base, resolved: offReasoning(generation, true), templateThinking: false });
  return fallback.trait === "off" ? [demanded, fallback] : [demanded];
}

/** The demanded reasoning spelling alone, for a wire whose turn composes no other axis with it: the agent-sdk mounts
 *  its tools as a server it drives, has no prefill, and no conflict row names it. */
export function demandedReasoningOf<A extends ChatApi>(
  api: A,
  connection: Resolved,
  generation: GenerationCapability,
  ask: ReasoningAsk,
): Candidate<ReasoningOption<A>, ReasoningTrait> {
  return planReasoning(api, connection, generation, ask)[0];
}
