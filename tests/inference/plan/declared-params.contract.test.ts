// @subject packages/contracts/src/inference/capability/override.ts
// @subject packages/inference/src/plan/override.ts
// A declared server parameter states a control its value fits: a slider's range is ordered and holds its default, a
// choice's default is one of its options, and two parameters are never one name under another spelling. The knob lookup
// that refuses a modelled body key reads every spelling the sampler tables give, and no two knobs share one. A name every
// object already has is refused as a parameter's key, with the reason. A write meets the text and choice bounds; a row
// stored past one still reads.
import type { ProviderDef, SamplerKnob } from "@orb/contracts/inference";
import {
  bodyKeyNameIssue,
  builtinProvider,
  DEFAULT_SAMPLER_KEYS,
  declaredParamsSchema,
  declaredParamsWriteSchema,
  declaredTwiceText,
  forbiddenBodyKeyText,
  MAX_PARAM_KEY_LENGTH,
  MAX_PARAM_TEXT_LENGTH,
  MAX_SELECT_OPTION_LENGTH,
  MAX_SELECT_OPTIONS,
  modelledKnobOf,
  SAMPLER_KNOBS,
  userConnectionSchema,
} from "@orb/contracts/inference";
import { FORBIDDEN_KEYS } from "@orb/kit/custom-parameters";
import { expect, test } from "@orb/testkit/node";
import { declaredParamValueOf } from "#inference/plan/override.ts";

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

// Every turn carries a declared text value, so each string a declaration or a preset stores has a bound; one past it is
// refused at its own field and names the bound.
const TEXT = { type: "text", key: "grammar", label: "Grammar", default: "" } as const;
const SELECT = { type: "select", key: "mode", label: "Mode", options: [{ value: "a" }], default: "a" } as const;
const pastText = "x".repeat(MAX_PARAM_TEXT_LENGTH + 1);
const pastOption = "x".repeat(MAX_SELECT_OPTION_LENGTH + 1);

/** Where a parse refused `value`, and whether each reason names `bound`. */
function refusalAt(result: ReturnType<typeof declaredParamsWriteSchema.safeParse>, bound: number): { readonly paths: string[]; readonly named: boolean } {
  const issues = result.error?.issues ?? [];
  return { paths: issues.map((issue) => issue.path.join(".")), named: issues.length > 0 && issues.every((issue) => issue.message.includes(String(bound))) };
}

test("a declared text default, a choice's value and label, and the choice count are bounded", () => {
  expect(declaredParamsWriteSchema.safeParse([{ ...TEXT, default: "x".repeat(MAX_PARAM_TEXT_LENGTH) }]).success).toBe(true);
  expect(
    declaredParamsWriteSchema.safeParse([{ ...SELECT, options: Array.from({ length: MAX_SELECT_OPTIONS }, (_, value) => ({ value })), default: 0 }]).success,
  ).toBe(true);
  expect(refusalAt(declaredParamsWriteSchema.safeParse([{ ...TEXT, default: pastText }]), MAX_PARAM_TEXT_LENGTH)).toEqual({
    paths: ["0.default"],
    named: true,
  });
  expect(
    refusalAt(declaredParamsWriteSchema.safeParse([{ ...SELECT, options: [{ value: pastOption }], default: pastOption }]), MAX_SELECT_OPTION_LENGTH),
  ).toEqual({
    paths: ["0.options.0.value", "0.default"],
    named: true,
  });
  expect(refusalAt(declaredParamsWriteSchema.safeParse([{ ...SELECT, options: [{ value: "a", label: pastOption }] }]), MAX_SELECT_OPTION_LENGTH)).toEqual({
    paths: ["0.options.0.label"],
    named: true,
  });
  const options = Array.from({ length: MAX_SELECT_OPTIONS + 1 }, (_, value) => ({ value }));
  expect(refusalAt(declaredParamsWriteSchema.safeParse([{ ...SELECT, options, default: 0 }]), MAX_SELECT_OPTIONS)).toEqual({
    paths: ["0.options"],
    named: true,
  });
});

test("a stored declaration past a bound a write meets still reads as stored", () => {
  const manyOptions = Array.from({ length: MAX_SELECT_OPTIONS + 1 }, (_, value) => ({ value }));
  const stored = {
    params: [
      { ...TEXT, default: pastText },
      { ...SELECT, key: "style", options: [{ value: pastOption, label: pastOption }], default: pastOption },
      { ...SELECT, options: manyOptions, default: 0 },
    ],
  };
  expect(userConnectionSchema.shape.declared.parse(stored)).toEqual(stored);
  // The row's next write meets every bound it is past.
  expect(declaredParamsWriteSchema.safeParse(stored.params).error?.issues.map((issue) => issue.path.join("."))).toEqual([
    "0.default",
    "1.options.0.value",
    "1.options.0.label",
    "1.default",
    "2.options",
  ]);
});

test("a body key name is one name, bounded, and never a name every object has", () => {
  expect(bodyKeyNameIssue("rep_pen")).toBeUndefined();
  expect(bodyKeyNameIssue("min-p")).toBeUndefined();
  for (const key of FORBIDDEN_KEYS) {
    expect(bodyKeyNameIssue(key)).toBe(forbiddenBodyKeyText(key));
  }
  expect(bodyKeyNameIssue("options.top_k")).toBeDefined();
  expect(bodyKeyNameIssue("k".repeat(MAX_PARAM_KEY_LENGTH + 1))).toBeDefined();
  // The same rule a declared parameter's key meets.
  expect(issuesOf(declaredParamsSchema.safeParse([{ ...SLIDER, key: "options.top_k" }]))).toEqual([bodyKeyNameIssue("options.top_k")]);
});

test("a stored value is read through the declaration: a number is clamped, anything of another type or off the options is the default", () => {
  expect(declaredParamValueOf(SLIDER, 9)).toBe(SLIDER.max);
  expect(declaredParamValueOf(SLIDER, -3)).toBe(SLIDER.min);
  expect(declaredParamValueOf(SLIDER, "0.9")).toBe(SLIDER.default);
  expect(declaredParamValueOf({ type: "select", key: "mode", label: "Mode", options: [{ value: "a" }, { value: "b" }], default: "a" }, "c")).toBe("a");
});
