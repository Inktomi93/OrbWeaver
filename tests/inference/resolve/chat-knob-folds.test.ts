// The chat knob funnel's folds with a stated outcome each: the quality dial's effort and temperature rungs, the preset's
// sampler order completed against what the server orders, and a reasoning budget fitted beside the reply cap, on a chat
// turn and on a side generation. Every case calls `resolveChat` over a stated capability and reads the knobs the wire
// would carry and the warnings that name what the capability refused.
// @subject packages/inference/src/plan/request.ts
// @subject packages/inference/src/plan/reasoning.ts
import type { GenerationCapability, ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { resolveChat } from "@orb/inference";
import { makeGenerationCapability, makeGenerationRead, makeOutputRoute } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

type Posture = "chat" | "side-gen";

function resolved(capability: Partial<GenerationCapability>, params: UserIntent, posture: Posture = "chat"): ReturnType<typeof resolveChat> {
  return resolveChat(params, makeGenerationRead(makeGenerationCapability(capability)), { posture, route: makeOutputRoute() });
}

function warned(warnings: readonly ResolvedWarning[], code: string): readonly ResolvedWarning[] {
  return warnings.filter((warning) => warning.code === code);
}

const LEVELS = ["minimal", "low", "medium", "high"] as const;
const DIAL_MODEL: Partial<GenerationCapability> = {
  reasoning: { mode: "effort", enabled: true, effortLevels: [...LEVELS] },
  sampling: { temperature: { min: 0, max: 2 } },
};

test.for([
  { quality: "fast", effort: "minimal", temperature: 0.5 },
  { quality: "balanced", effort: "medium", temperature: 0.7 },
  { quality: "deep", effort: "high", temperature: 1 },
] as const)("the $quality quality rung runs effort $effort at temperature $temperature", ({ quality, effort, temperature }) => {
  const knobs = resolved(DIAL_MODEL, { quality });
  expect([knobs.reasoning.effort, knobs.sampling.temperature]).toEqual([effort, temperature]);
  expect(knobs.warnings).toEqual([]);
});

test("an effort or temperature the user states beats the quality rung beneath it", () => {
  const knobs = resolved(DIAL_MODEL, { quality: "deep", effort: "low", temperature: 0.2 });
  expect([knobs.reasoning.effort, knobs.sampling.temperature]).toEqual(["low", 0.2]);
});

test("a quality rung the model cannot take is named: the effort it does not list and the temperature it never exposes", () => {
  const unlisted = resolved({ ...DIAL_MODEL, reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] } }, { quality: "fast" });
  expect(unlisted.reasoning.effort).toBeUndefined();
  expect(warned(unlisted.warnings, WARNING_CODE.effortDropped)).toEqual([
    expect.objectContaining({ message: expect.stringContaining('effort "minimal" ignored') }),
  ]);
  const noTemperature = resolved({ ...DIAL_MODEL, sampling: {} }, { quality: "fast" });
  expect(noTemperature.sampling.temperature).toBeUndefined();
  expect(warned(noTemperature.warnings, WARNING_CODE.samplingKnobDropped)).toEqual([expect.objectContaining({ knob: "temperature" })]);
  // Control: the same model with the knob takes the rung.
  expect(resolved(DIAL_MODEL, { quality: "fast" }).sampling.temperature).toBe(0.5);
});

// The stages a server orders: the movable ones, then adaptive-P, which picks the token and so always runs last.
const SERVER_ORDER = ["topK", "topP", "minP", "temperature", "adaptiveP"] as const;
const ORDERING_MODEL: Partial<GenerationCapability> = { sampling: { temperature: { min: 0, max: 2 }, samplerOrder: [...SERVER_ORDER] } };

test("a preset's sampler order runs first, the server's other stages follow in its own order, and the token-picking stage stays last", () => {
  expect(resolved(ORDERING_MODEL, { samplerOrder: ["temperature", "topK"] }).sampling.samplerOrder).toEqual([
    "temperature",
    "topK",
    "topP",
    "minP",
    "adaptiveP",
  ]);
  expect(resolved(ORDERING_MODEL, { samplerOrder: ["adaptiveP", "minP"] }).sampling.samplerOrder).toEqual(["minP", "topK", "topP", "temperature", "adaptiveP"]);
});

test("a preset stage the server cannot order is named once and the order it can run still rides", () => {
  const knobs = resolved(ORDERING_MODEL, { samplerOrder: ["dry", "xtc", "temperature"] });
  expect(knobs.sampling.samplerOrder).toEqual(["temperature", "topK", "topP", "minP", "adaptiveP"]);
  expect(warned(knobs.warnings, WARNING_CODE.samplingKnobDropped)).toEqual([
    {
      code: WARNING_CODE.samplingKnobDropped,
      knob: "samplerOrder",
      message: "samplerOrder stages dry, xtc ignored: this model's server cannot order them",
    },
  ]);
});

test("a server that orders no stage drops the preset's order by name", () => {
  const knobs = resolved({ sampling: { temperature: { min: 0, max: 2 } } }, { samplerOrder: ["temperature"] });
  expect(knobs.sampling.samplerOrder).toBeUndefined();
  expect(warned(knobs.warnings, WARNING_CODE.samplingKnobDropped)).toEqual([
    { code: WARNING_CODE.samplingKnobDropped, knob: "samplerOrder", message: "samplerOrder ignored: this model's server takes no sampler order" },
  ]);
});

test("a set knob that acts only where its stage runs sends the server's whole order when the preset stores none", () => {
  const model: Partial<GenerationCapability> = { sampling: { adaptiveTarget: { min: 0, max: 1 }, samplerOrder: [...SERVER_ORDER] } };
  expect(resolved(model, { adaptiveTarget: 0.5 }).sampling.samplerOrder).toEqual(SERVER_ORDER);
  // Control: the knob unset sends no order.
  expect(resolved(model, {}).sampling.samplerOrder).toBeUndefined();
});

const BUDGET_MODEL: Partial<GenerationCapability> = {
  reasoning: { mode: "budget", enabled: true, budgetRange: { min: 1024, max: 32_000 } },
  output: { maxTokens: { min: 1, max: 8192 }, modalities: ["text"] },
};

test("a chat turn's reasoning budget past its reply cap is clamped to what leaves 512 tokens for the answer, never under the model's least", () => {
  const roomy = resolved(BUDGET_MODEL, { thinkingBudgetTokens: 4000, maxOutputTokens: 6000 });
  expect(roomy.reasoning.budgetTokens).toBe(4000);
  expect(warned(roomy.warnings, WARNING_CODE.reasoningBudgetClamped)).toEqual([]);
  const tight = resolved(BUDGET_MODEL, { thinkingBudgetTokens: 4000, maxOutputTokens: 2000 });
  expect(tight.reasoning.budgetTokens).toBe(1488);
  expect(warned(tight.warnings, WARNING_CODE.reasoningBudgetClamped)).toEqual([expect.objectContaining({ appliedBudget: 1488 })]);
  // The cap leaves less than the model's least budget: the least runs.
  const tiny = resolved(BUDGET_MODEL, { thinkingBudgetTokens: 4000, maxOutputTokens: 1000 });
  expect(tiny.reasoning.budgetTokens).toBe(1024);
});

test("a side generation's budget is fitted beside its reply within the model's own cap, and the model's least budget wins over the reply", () => {
  const fits = resolved(BUDGET_MODEL, { thinkingBudgetTokens: 5000, maxOutputTokens: 1000 }, "side-gen");
  expect(fits.reasoning.budgetTokens).toBe(5000);
  const over = resolved(BUDGET_MODEL, { thinkingBudgetTokens: 8000, maxOutputTokens: 1000 }, "side-gen");
  expect(over.reasoning.budgetTokens).toBe(7192);
  expect(warned(over.warnings, WARNING_CODE.reasoningBudgetClamped)).toEqual([
    expect.objectContaining({
      appliedBudget: 7192,
      message: "reasoning budget 8000 does not fit beside the visible cap 1000 within the model's 8192: clamped to 7192",
    }),
  ]);
  // A reply cap that leaves the model less than its least budget still gets that least, and no less.
  const crowded = resolved(BUDGET_MODEL, { thinkingBudgetTokens: 5000, maxOutputTokens: 7500 }, "side-gen");
  expect(crowded.reasoning.budgetTokens).toBe(1024);
  expect(warned(crowded.warnings, WARNING_CODE.reasoningBudgetClamped)).toEqual([
    expect.objectContaining({ message: expect.stringMatching(/: clamped to 1024$/u) }),
  ]);
  const leastWins = resolved(
    {
      ...BUDGET_MODEL,
      reasoning: { mode: "budget", enabled: true, budgetRange: { min: 2000, max: 32_000 } },
      output: { maxTokens: { min: 1, max: 2048 }, modalities: ["text"] },
    },
    { thinkingBudgetTokens: 5000, maxOutputTokens: 1900 },
    "side-gen",
  );
  expect(leastWins.reasoning.budgetTokens).toBe(2000);
  expect(warned(leastWins.warnings, WARNING_CODE.reasoningBudgetClamped)).toEqual([
    expect.objectContaining({ message: expect.stringContaining("runs at the model's least budget 2000, and the visible reply shrinks to fit") }),
  ]);
});
