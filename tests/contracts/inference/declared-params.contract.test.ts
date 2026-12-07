// @subject packages/contracts/src/inference/capability/override.ts
// A declared server parameter states a control its value fits: a slider's range is ordered and holds its default, a
// choice's default is one of its options, and two parameters are never one name under another spelling. The knob lookup
// that refuses a modelled body key reads every spelling the sampler tables give, and no two knobs share one.
import { DEFAULT_SAMPLER_KEYS, declaredParamsSchema, declaredParamValueOf, modelledKnobOf, SAMPLER_KNOBS } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const SLIDER = { type: "slider", key: "tail_free", label: "Tail free", min: 0, max: 1, default: 0.5 } as const;

test("every spelling the sampler tables give a knob names that knob, and no spelling belongs to two", () => {
  for (const knob of SAMPLER_KNOBS) {
    expect(modelledKnobOf(DEFAULT_SAMPLER_KEYS[knob]), `${DEFAULT_SAMPLER_KEYS[knob]} is the ${knob} knob`).toBe(knob);
    expect(modelledKnobOf(knob), `${knob} names itself`).toBe(knob);
  }
  // A server's own spelling, and the same name hyphenated, cased and run together.
  expect(modelledKnobOf("rep_pen")).toBe("repetitionPenalty");
  expect(modelledKnobOf("Repeat-Penalty")).toBe("repetitionPenalty");
  expect(modelledKnobOf("tail_free")).toBeUndefined();
});

test("a slider that is not a range, a default outside its range or its options, and a second spelling of one key are refused", () => {
  expect(declaredParamsSchema.safeParse([SLIDER]).success).toBe(true);
  const refused = [
    [{ ...SLIDER, min: 1, max: 1 }],
    [{ ...SLIDER, default: 2 }],
    [{ type: "select", key: "mode", label: "Mode", options: [{ value: 0 }, { value: 1 }], default: 2 }],
    [SLIDER, { ...SLIDER, key: "Tail-Free" }],
    [{ ...SLIDER, key: "a.b" }],
  ];
  for (const list of refused) {
    expect(declaredParamsSchema.safeParse(list).success, JSON.stringify(list)).toBe(false);
  }
});

test("a stored value is read through the declaration: a number is clamped, anything of another type or off the options is the default", () => {
  expect(declaredParamValueOf(SLIDER, 9)).toBe(SLIDER.max);
  expect(declaredParamValueOf(SLIDER, -3)).toBe(SLIDER.min);
  expect(declaredParamValueOf(SLIDER, "0.9")).toBe(SLIDER.default);
  expect(declaredParamValueOf({ type: "select", key: "mode", label: "Mode", options: [{ value: "a" }, { value: "b" }], default: "a" }, "c")).toBe("a");
});
