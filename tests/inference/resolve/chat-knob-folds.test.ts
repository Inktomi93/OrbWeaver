// The chat knob funnel's folds with a stated outcome each: the stated effort and temperature, the preset's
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
  { effort: "minimal", temperature: 0.5 },
  { effort: "medium", temperature: 0.7 },
  { effort: "high", temperature: 1 },
] as const)("a stated effort $effort and temperature $temperature reach the wire as stated", ({ effort, temperature }) => {
  const knobs = resolved(DIAL_MODEL, { effort, temperature });
  expect([knobs.reasoning.effort, knobs.sampling.temperature]).toEqual([effort, temperature]);
  expect(knobs.warnings).toEqual([]);
});

// The execution mode is a per-turn ask beside the effort, not a level of it: a route states the modes it takes, and a
// route that states none drops the ask by name while the effort beside it still rides.
const MODES_MODEL: Partial<GenerationCapability> = {
  reasoning: { mode: "adaptive", enabled: true, effortLevels: [...LEVELS], executionModes: ["standard", "pro"] },
};

test("a stated reasoning mode rides where the route states the modes, and drops by name where it states none", () => {
  const stated = resolved(MODES_MODEL, { reasoningMode: "pro", effort: "high" });
  expect([stated.reasoningMode, stated.reasoning.effort]).toEqual(["pro", "high"]);
  expect(warned(stated.warnings, WARNING_CODE.reasoningModeDropped)).toEqual([]);
  // Control: an unset mode sends nothing even where the route states both, and the effort still rides.
  const unset = resolved(MODES_MODEL, { effort: "high" });
  expect(unset.reasoningMode).toBeUndefined();
  expect(unset.warnings).toEqual([]);
  const silent = resolved({ reasoning: { mode: "adaptive", enabled: true, effortLevels: [...LEVELS] } }, { reasoningMode: "pro", effort: "high" });
  expect([silent.reasoningMode, silent.reasoning.effort]).toEqual([undefined, "high"]);
  expect(warned(silent.warnings, WARNING_CODE.reasoningModeDropped)).toEqual([
    { code: WARNING_CODE.reasoningModeDropped, message: "reasoning mode ignored: this model offers no reasoning mode on this route" },
  ]);
});

test("an effort the model cannot take is named, and a temperature it never exposes is dropped with a name", () => {
  const unlisted = resolved({ ...DIAL_MODEL, reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] } }, { effort: "minimal" });
  expect(unlisted.reasoning.effort).toBe("low");
  expect(warned(unlisted.warnings, WARNING_CODE.effortClamped)).toEqual([
    expect.objectContaining({ message: expect.stringContaining('effort "minimal" sent as "low"') }),
  ]);
  const noTemperature = resolved({ ...DIAL_MODEL, sampling: {} }, { temperature: 0.5 });
  expect(noTemperature.sampling.temperature).toBeUndefined();
  expect(warned(noTemperature.warnings, WARNING_CODE.samplingKnobDropped)).toEqual([expect.objectContaining({ knob: "temperature" })]);
  // Control: the same model with the knob takes it.
  expect(resolved(DIAL_MODEL, { temperature: 0.5 }).sampling.temperature).toBe(0.5);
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

// The mandatory clamp lands on the lowest level the route's wire spells: the Messages wire has no `minimal`, any other
// route does, so the same model clamps to `minimal` there.
const MANDATORY_MODEL: Partial<GenerationCapability> = {
  reasoning: { mode: "adaptive", enabled: true, mandatory: true, effortLevels: ["minimal", "low", "medium"] },
};

test("a mandatory model clamps a side-generation off to its lowest level on a wire that spells it, and to the lowest spelled level on the Messages wire", () => {
  const clamp = (reasoningChannel: "anthropic-thinking" | undefined): unknown =>
    resolveChat({}, makeGenerationRead(makeGenerationCapability(MANDATORY_MODEL)), {
      posture: "side-gen",
      route: { features: { ...makeOutputRoute().features, ...(reasoningChannel === undefined ? {} : { reasoningChannel }) } },
    }).warnings.find((warning) => warning.code === WARNING_CODE.reasoningMandatoryClamp);
  expect(clamp(undefined)).toMatchObject({ appliedEffort: "minimal" });
  expect(clamp("anthropic-thinking")).toMatchObject({ appliedEffort: "low" });
});

const BUDGET_RANGE = { min: 1024, max: 32_000 } as const;

test("a mandatory model with no level to clamp to is told its off was ignored, and one that thinks on a budget runs at the budget's least", () => {
  const noLevels = resolved({ reasoning: { mode: "adaptive", enabled: true, mandatory: true, effortLevels: [] } }, { effort: "none" });
  expect(noLevels.reasoning.enabled).toBe(false);
  expect(warned(noLevels.warnings, WARNING_CODE.reasoningMandatoryClamp)).toEqual([
    expect.objectContaining({ message: 'reasoning is mandatory on this model: effort "none" ignored, it thinks by default' }),
  ]);
  // A side generation asks for no reasoning; a mandatory budget model answers with the least budget it takes.
  const budget = resolved({ reasoning: { mode: "budget", enabled: true, mandatory: true, budgetRange: BUDGET_RANGE } }, {}, "side-gen");
  expect(budget.reasoning).toMatchObject({ enabled: true, budgetTokens: BUDGET_RANGE.min });
  expect(warned(budget.warnings, WARNING_CODE.reasoningMandatoryClamp)).toHaveLength(1);
});

test("a thinking budget on a model that reasons by level is dropped by name, adaptive and effort alike, and rides on a budget model", () => {
  const adaptive = resolved({ reasoning: { mode: "adaptive", enabled: true, effortLevels: ["low", "medium"] } }, { thinkingBudgetTokens: 2048, effort: "low" });
  expect(warned(adaptive.warnings, WARNING_CODE.adaptiveBudgetDropped)).toHaveLength(1);
  expect(adaptive.reasoning).toMatchObject({ enabled: true, effort: "low" });
  const level = resolved({ reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium"] } }, { thinkingBudgetTokens: 2048, effort: "low" });
  expect(warned(level.warnings, WARNING_CODE.samplingKnobDropped)).toEqual([expect.objectContaining({ knob: "thinkingBudgetTokens" })]);
  expect(level.reasoning).toMatchObject({ enabled: true, effort: "low" });
  // Control: a budget model takes the budget as stated, and names nothing.
  const budget = resolved({ reasoning: { mode: "budget", enabled: true, budgetRange: BUDGET_RANGE } }, { thinkingBudgetTokens: 2048 });
  expect(budget.reasoning).toMatchObject({ enabled: true, budgetTokens: 2048 });
  expect(budget.warnings).toEqual([]);
});

test("a sampler the model takes only with reasoning off is withheld whenever the reasoning fold says the model thinks", () => {
  // A mandatory model thinks on an unset turn even where it states reasoning off by default.
  const mandatory: Partial<GenerationCapability> = {
    reasoning: { mode: "effort", enabled: true, mandatory: true, defaultEnabled: false, effortLevels: ["low", "high"], offOnlySamplers: ["temperature"] },
    sampling: { temperature: { min: 0, max: 2 } },
  };
  const withheld = resolved(mandatory, { temperature: 0.7 });
  expect(withheld.sampling.temperature).toBeUndefined();
  expect(warned(withheld.warnings, WARNING_CODE.samplingKnobDropped)).toEqual([expect.objectContaining({ knob: "temperature" })]);
  // The control: the same model with no mandate, turned off, does not think, so the sampler rides.
  const optional = resolved(
    { ...mandatory, reasoning: { ...mandatory.reasoning, mode: "effort", enabled: true, mandatory: false } },
    { temperature: 0.7, effort: "none" },
  );
  expect(optional.sampling.temperature).toBe(0.7);
});

test("a logprob depth past the route's ceiling is sent at the ceiling and named, and one within it rides silent", () => {
  const route = { logprobs: { maxDepth: 5 } } as const;
  const cut = resolved(route, { logprobs: 20 });
  expect(cut.logprobs).toBe(5);
  expect(warned(cut.warnings, WARNING_CODE.samplingKnobClamped)).toEqual([expect.objectContaining({ knob: "logprobs", value: 5 })]);
  // The control: a depth the route takes rides as asked, with no warning.
  const kept = resolved(route, { logprobs: 3 });
  expect(kept.logprobs).toBe(3);
  expect(kept.warnings).toEqual([]);
});
