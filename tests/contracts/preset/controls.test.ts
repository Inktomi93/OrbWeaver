// @subject packages/contracts/src/preset/controls.ts
// The preset control registry decides what a background task takes from its preset (D304) and which stored values a
// generation drops on a model that cannot use them (D68). A chat-only sampler, a reasoning carry rung and the
// `advanced` group never reach a role; the Reasoning switch and the effort level are separate capability questions on
// one field.
import type { GenerationCapability } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { controlOfferOf, rolePresetParamsOf, statedOnRoutes, statesKnob } from "@orb/contracts/preset";
import { makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const STORED: UserIntent = {
  temperature: 0.7,
  banEos: true,
  maxContextTokens: 8192,
  maxOutputTokens: 512,
  effort: "high",
  thinkingBudgetTokens: 2048,
  samplerOrder: ["temperature", "topP"],
  carryReasoning: "conversation",
  thinkingDisplay: "summarized",
  replyMedia: "text+image",
  advanced: { parallelToolCalls: false, squashSystemMessages: true },
};

test("a role preset keeps its role fields and drops every chat-only one", () => {
  expect(rolePresetParamsOf(STORED)).toEqual({
    temperature: 0.7,
    maxContextTokens: 8192,
    maxOutputTokens: 512,
    effort: "high",
    thinkingBudgetTokens: 2048,
    samplerOrder: ["temperature", "topP"],
  });
});

// An effort model that may switch reasoning off, and one that always reasons.
const SWITCHABLE: GenerationCapability = makeGenerationCapability({
  sampling: { temperature: { min: 0, max: 2 } },
  reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "high"] },
});
const MANDATORY: GenerationCapability = { ...SWITCHABLE, reasoning: { ...SWITCHABLE.reasoning, mandatory: true } };

test("the Reasoning switch and the effort level answer separately for one field", () => {
  expect([statesKnob(SWITCHABLE, "reasoning"), statesKnob(SWITCHABLE, "effort")]).toEqual([true, true]);
  expect([statesKnob(MANDATORY, "reasoning"), statesKnob(MANDATORY, "effort")]).toEqual([false, true]);
  // A stored off rides only where the switch exists; a stored level rides on both.
  expect(statedOnRoutes({ effort: "none" }, [SWITCHABLE])).toEqual({ effort: "none" });
  expect(statedOnRoutes({ effort: "none" }, [MANDATORY])).toEqual({});
  expect(statedOnRoutes({ effort: "high" }, [MANDATORY])).toEqual({ effort: "high" });
});

test("a generation keeps app settings and drops every model control the capability does not state", () => {
  expect(statedOnRoutes(STORED, [SWITCHABLE])).toEqual({
    temperature: 0.7,
    maxContextTokens: 8192,
    maxOutputTokens: 512,
    effort: "high",
    advanced: { squashSystemMessages: true },
  });
});

// Opus 4.5's shape: extended thinking only, with an effort that rides beside the budget and tops out below the shared row's.
const BESIDE_BUDGET: GenerationCapability = makeGenerationCapability({
  reasoning: {
    mode: "budget",
    enabled: true,
    budgetRange: { min: 1024, max: 63_000 },
    effortLevels: ["low", "medium", "high", "max"],
    budgetEffortLevels: ["low", "medium", "high"],
  },
});

test("a budget model that takes an effort beside its budget offers those levels, and one that takes none states no effort", () => {
  expect(statesKnob(BESIDE_BUDGET, "effort")).toBe(true);
  expect(controlOfferOf(BESIDE_BUDGET, "effort")).toEqual({ kind: "effort", levels: ["low", "medium", "high"] });
  const budgetOnly = makeGenerationCapability({
    reasoning: { ...BESIDE_BUDGET.reasoning, budgetEffortLevels: undefined },
  });
  expect(statesKnob(budgetOnly, "effort")).toBe(false);
});

// Sonnet 4.5's shape: extended thinking only, and no effort rides beside the budget, so the editor hides Effort (D68).
const BUDGET_ONLY: GenerationCapability = makeGenerationCapability({
  reasoning: { mode: "budget", enabled: true, budgetRange: { min: 1024, max: 63_000 } },
});

test("a stored effort drops on a budget model that takes none beside its budget, and rides where the model takes it", () => {
  expect(statesKnob(BUDGET_ONLY, "effort")).toBe(false);
  expect(statedOnRoutes({ effort: "high", temperature: 1 }, [BUDGET_ONLY])).not.toHaveProperty("effort");
  // Control: a route that does take the effort keeps it, and a chosen off survives on the budget model.
  expect(statedOnRoutes({ effort: "high" }, [BUDGET_ONLY, BESIDE_BUDGET])).toMatchObject({ effort: "high" });
  expect(statedOnRoutes({ effort: "none" }, [BUDGET_ONLY])).toMatchObject({ effort: "none" });
});
