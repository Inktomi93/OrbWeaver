// The params panel's model: which controls the deck draws and what each is drawn with, read off the server's carriage
// (`preset.resolveEffective`'s `carriage`). The server asks the turn's own planners on every route the connection offers
// (`presetCarriageOf` in `@orb/inference`), so a control shows exactly where some route carries it and this file
// re-decides nothing from a capability range, a wire or a provider. A refused control is not rendered (D68): no
// disabled slider and no marked row. A cluster with nothing left disappears, with no empty-state line in its place. The
// stored value stays and never affects a generation.
//
// The `quality` dial (fast/balanced/deep) is a distinct user field the server-side resolver maps onto the descriptor
// axes; this client model owns only the dial's display copy.

import type { EffortLevel, Range, ReasoningDisplayMode, SamplerStage, Verbosity } from "@orb/contracts/inference";
import { WHOLE_CONTEXT_WINDOW } from "@orb/contracts/inference";
import type { CapabilityKnob, ControlsCarriage, Quality, SamplerServerOffer } from "@orb/contracts/preset";
import { carriedOffer, QUALITY_LEVELS } from "@orb/contracts/preset";
import type { SelectItems } from "@orb/ui/select/items";
import type { SamplingKnobSpec } from "./sampling-knob-catalog.ts";
import { SAMPLING_KNOB_CATALOG, SAMPLING_KNOBS } from "./sampling-knob-catalog.ts";
import { WHOLE_CONTEXT_LABEL } from "./sent-as-names.ts";

/** One renderable sampling knob — a spec PLUS the range of the route that carries it. */
export interface ResolvedSamplingKnob extends SamplingKnobSpec {
  readonly range: Range;
  /** How the carrying route's server takes the knob, where the carriage says. */
  readonly server?: SamplerServerOffer | undefined;
}

/** Does some route the connection offers carry this control? */
export function carries(controls: ControlsCarriage, knob: CapabilityKnob): boolean {
  return controls[knob].status === "carried";
}

/** The sampling sliders the panel renders: each numeric sampler a route carries, at that route's range. A connection
 *  that carries none yields `[]`, so the cluster has no sliders; a refused knob is absent, never a disabled slider. */
export function samplingKnobsFor(controls: ControlsCarriage): readonly ResolvedSamplingKnob[] {
  return SAMPLING_KNOBS.flatMap((spec) => {
    const offer = carriedOffer(controls[spec.key], "range");
    return offer === undefined ? [] : [{ ...spec, range: offer.range, ...(offer.server === undefined ? {} : { server: offer.server }) }];
  });
}

/** The value a knob's slider shows by name, where the carrying route's server spells "the whole context". */
export function knobSpecialOf(knob: ResolvedSamplingKnob): { readonly value: number; readonly label: string } | undefined {
  return knob.server?.wholeContext === true ? { value: WHOLE_CONTEXT_WINDOW, label: WHOLE_CONTEXT_LABEL } : undefined;
}

/** The stages the carrying route can order, in its default order; `undefined` where no route takes an order (D295). */
export function samplerStagesFor(controls: ControlsCarriage): readonly SamplerStage[] | undefined {
  return carriedOffer(controls.samplerOrder, "stages")?.stages;
}

/** A stage's name in the order list — a knob stage reuses the knob's own label. */
export const SAMPLER_STAGE_LABELS: Readonly<Record<SamplerStage, string>> = {
  penalties: "Repetition penalties",
  dry: "DRY",
  topNSigma: SAMPLING_KNOB_CATALOG.topNSigma.label,
  topK: SAMPLING_KNOB_CATALOG.topK.label,
  topA: SAMPLING_KNOB_CATALOG.topA.label,
  typicalP: SAMPLING_KNOB_CATALOG.typicalP.label,
  topP: SAMPLING_KNOB_CATALOG.topP.label,
  minP: SAMPLING_KNOB_CATALOG.minP.label,
  xtc: "XTC",
  temperature: SAMPLING_KNOB_CATALOG.temperature.label,
  adaptiveP: "Adaptive-P",
};

/** The effort levels the Reasoning cluster offers, or `undefined` where no route takes a level. */
export function effortLevelsFor(controls: ControlsCarriage): readonly EffortLevel[] | undefined {
  return carriedOffer(controls.effort, "effort")?.levels;
}

/** The thinking-budget range the Reasoning cluster offers, or `undefined` where no route takes a budget. */
export function budgetRangeFor(controls: ControlsCarriage): Range | undefined {
  return carriedOffer(controls.thinkingBudgetTokens, "range")?.range;
}

/** The logprob depths the Output cluster offers, or `undefined` where no route returns token logprobs. */
export function logprobDepthFor(controls: ControlsCarriage): Range | undefined {
  return carriedOffer(controls.logprobs, "range")?.range;
}

/** The reasoning display modes offered, or `undefined` where no route takes one. */
export function displayModesFor(controls: ControlsCarriage): readonly ReasoningDisplayMode[] | undefined {
  return carriedOffer(controls.thinkingDisplay, "display")?.modes;
}

/** The verbosity levels the panel renders, or `undefined` where no route honours verbosity (the row is then absent). */
export function verbosityLevelsFor(controls: ControlsCarriage): readonly Verbosity[] | undefined {
  return carriedOffer(controls.verbosity, "verbosity")?.levels;
}

// ── The quality dial (the primary ergonomic control) ─────────────────────────

/** Keyed by the canonical union so a new quality level is a `tsc` error until it has a label. The deck's
 *  one-line gloss (`qualityDeckGloss`) already says what a level does, so there is no description here. */
const QUALITY_META: Record<Quality, { readonly label: string }> = {
  fast: { label: "Fast" },
  balanced: { label: "Balanced" },
  deep: { label: "Deep" },
};

/** One quality-dial option (the dial's segmented picker). */
interface QualityOption {
  readonly value: Quality;
  readonly label: string;
}

// The quality-dial options in canonical order (fast → balanced → deep). The raw descriptor knobs
//  above live under the panel's "advanced" reveal.

const QUALITY_OPTIONS: readonly QualityOption[] = QUALITY_LEVELS.map((value) => ({
  value,
  label: QUALITY_META[value].label,
}));

/** The select's OFF arm (owner ruling O-18: the segmented strip dies, quality becomes a dropdown with a
 *  "don't use quality" option). A UI-ONLY sentinel: OFF is STORED AS THE ABSENCE of `params.quality`, which
 *  is already the funnel's own off arm — `packages/inference/src/plan/request.ts` feeds neither `QUALITY_EFFORT` nor
 *  `QUALITY_SAMPLING` when the field is undefined, and `DEFAULT_PROMPT_CONFIG.params` ships `{}`. A FOURTH
 *  `QUALITY_LEVELS` member would be the opposite of that: it would force an `"off"` row into both dial
 *  Records — a mapping that materializes defaults for "no mapping" — which is exactly what the G8 tri-state
 *  retirement ruled against (a stored third state for what an existing mechanism already expresses). So the
 *  dropdown NAMES the absence; it does not mint a value for it. */
const QUALITY_OFF = "off";

/** The dial as SELECT items — the OFF arm first, then the levels in canonical order. `SelectItems` (not
 *  `QualityOption[]`): the OFF arm is not a `Quality`, and a select renders labels, not descriptions. */
export const QUALITY_SELECT_ITEMS: SelectItems = [
  { value: QUALITY_OFF, label: "Don't use quality" },
  ...QUALITY_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
];

/** The select's value for a stored dial — the OFF sentinel when nothing is stored, never an empty string
 *  (an empty Select renders its placeholder, and "no quality" is a real, named arm here, not an unset one). */
export function qualitySelectValue(quality: Quality | undefined): string {
  return quality ?? QUALITY_OFF;
}

/** The stored dial for a select value — OFF (and any unknown string) writes the ABSENCE. */
export function qualityFromSelect(value: string | null): Quality | undefined {
  return QUALITY_LEVELS.find((level) => level === value);
}

// The quality→axes mapping lives server-side, not here — this client model owns only the dial's
// display copy; it must not re-map quality → effort (a second derivation would drift from the funnel).

// ── The large-integer arm's keyboard paging (redesign §4.1) ──────────────────────────────────────────

/** How many PageUp/PageDown steps cross a whole range — the paging feel the §4.1 integer arm specifies
 *  ("a range-sized largeStep, ~1/64th of the span"). */
const PAGE_STEPS_PER_RANGE = 64;

/** PageUp/PageDown paging for a LARGE integer range: ~1/64th of the span, rounded to a power of two and
 *  floored at 1. ONE home — output, context and the thinking budget all page the same way, and a
 *  per-cluster spelling would drift. */
export function pageStep(min: number, max: number): number {
  const span = Math.max(max - min, 1);
  return Math.max(2 ** Math.round(Math.log2(span / PAGE_STEPS_PER_RANGE)), 1);
}
