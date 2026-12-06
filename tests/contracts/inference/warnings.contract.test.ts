// Pins warning code spellings as wire values: it asserts their membership in two vocabularies, which a derived value would not test.
import { ADJUSTED_KNOBS } from "@orb/contracts/chat";
import { emittedWarningSchema, resolvedWarningSchema, WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { CHAT_WARNING_CODES, PROVIDER_ADJUSTMENT_KINDS } from "#contracts/chat/bus.ts";

test("cold inference and chat imports initialize shared warning vocabulary without merging independent axes", () => {
  for (const code of Object.values(WARNING_CODE)) {
    expect(resolvedWarningSchema.parse({ code, message: "operator context" })).toEqual({ code, message: "operator context" });
  }
  for (const knob of ADJUSTED_KNOBS) {
    expect(resolvedWarningSchema.parse({ code: "sampling_knob_dropped", message: "operator context", knob }).knob).toBe(knob);
  }
  expect(resolvedWarningSchema.safeParse({ code: "settings_adjusted", message: "not a resolver code" }).success).toBe(false);
  expect(CHAT_WARNING_CODES).toContain("settings_adjusted");
  expect(PROVIDER_ADJUSTMENT_KINDS).toContain("sampling_knob_dropped");
  expect(new Set(Object.values(WARNING_CODE))).not.toEqual(new Set(PROVIDER_ADJUSTMENT_KINDS));
  expect(resolvedWarningSchema.safeParse({ code: "sampling_knob_dropped", message: "operator context", knob: "privateKnob" }).success).toBe(false);
  expect(resolvedWarningSchema.safeParse({ code: "reasoning_mandatory_clamp", message: "operator context", appliedEffort: "none" }).success).toBe(false);
  expect(resolvedWarningSchema.safeParse({ code: "cache_control_adjusted", message: "operator context", privateInput: true }).success).toBe(false);
});

test("an image feature drop is emitted only with the field it names and the value it was asked", () => {
  const code = WARNING_CODE.imageFeatureDropped;
  const dropped = { code, message: "the images API has no seed channel", field: "seed", value: 42 };
  expect(emittedWarningSchema.parse(dropped)).toEqual(dropped);
  const ratio = { code, message: "the images API has no ratio channel", field: "aspectRatio", value: "16:9" };
  expect(emittedWarningSchema.parse(ratio)).toEqual(ratio);
  expect(emittedWarningSchema.safeParse({ code, message: dropped.message, value: 42 }).success).toBe(false);
  expect(emittedWarningSchema.safeParse({ code, message: dropped.message, field: "seed" }).success).toBe(false);
  expect(emittedWarningSchema.safeParse({ ...dropped, field: "size" }).success).toBe(false);
  // A value of the other field's type is refused, so a mismatched drop cannot be emitted.
  expect(emittedWarningSchema.safeParse({ ...dropped, value: "42" }).success).toBe(false);
  expect(emittedWarningSchema.safeParse({ ...ratio, value: 169 }).success).toBe(false);
  // The override names its fact by key tuple, never a joined field string, and carries no `value`.
  expect(emittedWarningSchema.safeParse({ code: WARNING_CODE.declaredOverridesMeasured, message: "declared wins", field: "context.window" }).success).toBe(
    false,
  );
  expect(
    emittedWarningSchema.safeParse({ code: WARNING_CODE.declaredOverridesMeasured, message: "declared wins", leaf: ["context", "window"], value: "1" }).success,
  ).toBe(false);
  expect(emittedWarningSchema.safeParse({ code: WARNING_CODE.declaredOverridesMeasured, message: "declared wins", leaf: ["context", "window"] }).success).toBe(
    true,
  );
});
