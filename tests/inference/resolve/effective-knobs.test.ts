// What the preset deck shows beside each knob: the value the turn resolves to and the rung that produced it. A stated knob
// reads `explicit`, or `clamped` when the model moved it; the quality dial supplies `quality`; the model's own default is
// `modelDefault`; an unset output cap shows the engine's `floor`; an unset sampler shows the server's own default; and a
// knob nothing is known about has no reading at all.
// @subject packages/inference/src/resolve/effective-knobs.ts
import type { GenerationCapability } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { DEFAULT_MAX_OUTPUT_TOKENS } from "@orb/contracts/preset";
import { effectiveKnobReadings, resolveChat } from "@orb/inference";
import { makeGenerationCapability, makeGenerationRead, makeOutputRoute } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

function readings(params: UserIntent, overrides: Partial<GenerationCapability> = {}): ReturnType<typeof effectiveKnobReadings> {
  const capability = makeGenerationCapability(overrides);
  const resolved = resolveChat(params, makeGenerationRead(capability), { route: makeOutputRoute() });
  return effectiveKnobReadings(params, capability, resolved);
}

const SAMPLING = { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 } } as const;
const EFFORTS: GenerationCapability["reasoning"] = { mode: "effort", enabled: true, effortLevels: ["minimal", "low", "medium", "high"] };

test("a stated sampler reads explicit, and clamped when the model's range moved it", () => {
  expect(readings({ temperature: 0.3 }, { sampling: SAMPLING }).temperature).toEqual({ value: 0.3, provenance: "explicit" });
  expect(readings({ temperature: 5 }, { sampling: SAMPLING }).temperature).toEqual({ value: 2, provenance: "clamped" });
});

test("the quality dial supplies temperature and effort, an explicit knob beats it, and a model that moves or lacks the dial's value shows that", () => {
  const dialed = readings({ quality: "fast" }, { sampling: SAMPLING, reasoning: EFFORTS });
  expect(dialed.temperature).toEqual({ value: 0.5, provenance: "quality" });
  expect(dialed.effort).toEqual({ value: "minimal", provenance: "quality" });
  const stated = readings({ quality: "fast", temperature: 1.2, effort: "high" }, { sampling: SAMPLING, reasoning: EFFORTS });
  expect(stated.temperature).toEqual({ value: 1.2, provenance: "explicit" });
  expect(stated.effort).toEqual({ value: "high", provenance: "explicit" });
  // `deep` asks for temperature 1.0 and effort `high`; this model allows temperature only to 0.8 and has no `high` effort.
  const moved = readings({ quality: "deep" }, { sampling: { temperature: { min: 0, max: 0.8 } }, reasoning: { ...EFFORTS, effortLevels: ["low", "medium"] } });
  expect(moved.temperature).toEqual({ value: 0.8, provenance: "clamped" });
  // A level the model lacks is dropped, never swapped for another: the deck shows no effort rather than one nobody asked for.
  expect(moved.effort).toBeUndefined();
});

test("an effort the model supplies itself reads modelDefault, and a chosen off reads none beside a model that cannot reason as no effort at all", () => {
  expect(readings({}, { reasoning: { ...EFFORTS, defaultEffort: "medium" } }).effort).toEqual({ value: "medium", provenance: "modelDefault" });
  expect(readings({ effort: "none" }, { reasoning: EFFORTS }).effort).toEqual({ value: "none", provenance: "explicit" });
  // Control: a model with no reasoning has no effort knob to show, even when a stored preset states one.
  expect(readings({ effort: "none" }, { reasoning: { mode: "none", enabled: false } }).effort).toBeUndefined();
});

test("a budget model shows its thinking budget and no effort", () => {
  const shown = readings({ thinkingBudgetTokens: 4000 }, { reasoning: { mode: "budget", enabled: true, budgetRange: { min: 1024, max: 32_000 } } });
  expect(shown.thinkingBudgetTokens).toEqual({ value: 4000, provenance: "explicit" });
  expect(shown.effort).toBeUndefined();
});

test("an unset output cap shows the engine floor, and a stated one shows itself", () => {
  expect(readings({}).maxOutputTokens).toEqual({ value: DEFAULT_MAX_OUTPUT_TOKENS, provenance: "floor" });
  expect(readings({ maxOutputTokens: 700 }).maxOutputTokens).toEqual({ value: 700, provenance: "explicit" });
});

test("an unset sampler shows the route's default before the server's, only for a sampler the model states", () => {
  expect(readings({}, { sampling: SAMPLING, samplingDefaults: { temperature: 0.8 } }).temperature).toEqual({ value: 0.8, provenance: "serverDefault" });
  expect(readings({}, { sampling: SAMPLING, samplingDefaults: { temperature: 0.8 }, routeSamplingDefaults: { temperature: 0.6 } }).temperature).toEqual({
    value: 0.6,
    provenance: "serverDefault",
  });
  // Control: a server default for a sampler the model does not state has no row to show it on.
  expect(readings({}, { sampling: { topP: SAMPLING.topP }, samplingDefaults: { temperature: 0.8 } }).temperature).toBeUndefined();
});

test("a stored knob the model does not honour has no reading", () => {
  expect(readings({ topK: 40, minP: 0.1 }, { sampling: SAMPLING })).not.toHaveProperty("topK");
  expect(readings({ topK: 40, minP: 0.1 }, { sampling: SAMPLING })).not.toHaveProperty("minP");
});

test("only the image ask is a reply-media reading", () => {
  const imageModel = { output: { maxTokens: { min: 1, max: 8192 }, modalities: ["text", "image"] } } satisfies Partial<GenerationCapability>;
  expect(readings({ replyMedia: "text+image" }, imageModel).replyMedia).toEqual({ value: "text+image", provenance: "explicit" });
  expect(readings({ replyMedia: "text" }, imageModel).replyMedia).toBeUndefined();
});
