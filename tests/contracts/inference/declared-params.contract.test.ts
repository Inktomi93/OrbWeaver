// @subject packages/contracts/src/inference/capability/override.ts
// A declared server parameter states a control its value fits: a slider's range is ordered and holds its default, a
// choice's default is one of its options, and two parameters are never one name under another spelling. The knob lookup
// that refuses a modelled body key reads every spelling the sampler tables give, and no two knobs share one. A name every
// object already has is refused as a parameter's key, with the reason.
import type { ProviderDef, SamplerKnob } from "@orb/contracts/inference";
import {
  builtinProvider,
  DEFAULT_SAMPLER_KEYS,
  declaredParamsSchema,
  declaredParamValueOf,
  declaredTwiceText,
  forbiddenBodyKeyText,
  modelledKnobOf,
  SAMPLER_KNOBS,
} from "@orb/contracts/inference";
import { FORBIDDEN_KEYS } from "@orb/kit/custom-parameters";
import { expect, test } from "@orb/testkit/node";

const REPETITION_PENALTY = "repetitionPenalty" satisfies SamplerKnob;
const SLIDER = { type: "slider", key: "tail_free", label: "Tail free", min: 0, max: 1, default: 0.5 } as const;

function rowOf(id: string): ProviderDef {
  const row = builtinProvider(id);
  if (row === undefined) {
    throw new Error(`${id} is a built-in row`);
  }
  return row;
}

/** KoboldCpp's own spellings of the repetition penalty that are neither the shared key nor the knob's name. */
const KOBOLD_REP_PEN = rowOf("koboldcpp")
  .routes.flatMap((route) => route.features?.samplerAliases?.[REPETITION_PENALTY] ?? [])
  .filter((key) => key !== DEFAULT_SAMPLER_KEYS[REPETITION_PENALTY] && key !== REPETITION_PENALTY);

/** The messages a parse of `value` refused it with. */
function issuesOf(result: { readonly success: boolean; readonly error?: { readonly issues: readonly { readonly message: string }[] } | undefined }): string[] {
  return result.error?.issues.map((issue) => issue.message) ?? [];
}

test("every spelling the sampler tables give a knob names that knob, and no spelling belongs to two", () => {
  for (const knob of SAMPLER_KNOBS) {
    expect(modelledKnobOf(DEFAULT_SAMPLER_KEYS[knob]), `${DEFAULT_SAMPLER_KEYS[knob]} is the ${knob} knob`).toBe(knob);
    expect(modelledKnobOf(knob), `${knob} names itself`).toBe(knob);
  }
  // A server's own spelling, and the same name hyphenated, cased and run together.
  expect(KOBOLD_REP_PEN.length).toBeGreaterThan(0);
  for (const spelling of KOBOLD_REP_PEN) {
    expect(modelledKnobOf(spelling)).toBe(REPETITION_PENALTY);
    expect(modelledKnobOf(spelling.toUpperCase().replaceAll("_", "-"))).toBe(REPETITION_PENALTY);
  }
  expect(modelledKnobOf("tail_free")).toBeUndefined();
});

test("a slider that is not a range, a default outside its range or its options, and a second spelling of one key are refused", () => {
  expect(declaredParamsSchema.safeParse([SLIDER]).success).toBe(true);
  const refused = [
    [{ ...SLIDER, min: 1, max: 1 }],
    [{ ...SLIDER, default: 2 }],
    [{ type: "select", key: "mode", label: "Mode", options: [{ value: 0 }, { value: 1 }], default: 2 }],
    [{ ...SLIDER, key: "a.b" }],
  ];
  for (const list of refused) {
    expect(declaredParamsSchema.safeParse(list).success, JSON.stringify(list)).toBe(false);
  }
  expect(issuesOf(declaredParamsSchema.safeParse([SLIDER, { ...SLIDER, key: "Tail-Free" }]))).toEqual([declaredTwiceText("Tail-Free")]);
});

test.for(FORBIDDEN_KEYS)("%s is refused as a parameter's key, with the reason", (key) => {
  // The control: the same parameter under a free name parses.
  expect(declaredParamsSchema.safeParse([SLIDER]).success).toBe(true);
  expect(issuesOf(declaredParamsSchema.safeParse([{ ...SLIDER, key }]))).toEqual([forbiddenBodyKeyText(key)]);
});

test("a stored value is read through the declaration: a number is clamped, anything of another type or off the options is the default", () => {
  expect(declaredParamValueOf(SLIDER, 9)).toBe(SLIDER.max);
  expect(declaredParamValueOf(SLIDER, -3)).toBe(SLIDER.min);
  expect(declaredParamValueOf(SLIDER, "0.9")).toBe(SLIDER.default);
  expect(declaredParamValueOf({ type: "select", key: "mode", label: "Mode", options: [{ value: "a" }, { value: "b" }], default: "a" }, "c")).toBe("a");
});
