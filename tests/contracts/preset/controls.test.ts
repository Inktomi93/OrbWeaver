// @subject packages/contracts/src/preset/controls.ts
// The preset control registry decides what a background task takes from its preset (D304) and which stored values a
// generation drops on a model that cannot use them (D68). A chat-only sampler, a reasoning carry rung and the
// `advanced` group never reach a role; the Reasoning switch and the effort level are separate capability questions on
// one field. Which stored values a generation keeps is `tests/inference/contract/stated-on-routes.test.ts`.
import type { GenerationCapability } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { controlOfferOf, rolePresetParamsOf, statesKnob } from "@orb/contracts/preset";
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

test("a budget model that takes no effort beside its budget states no effort", () => {
  expect(statesKnob(BUDGET_ONLY, "effort")).toBe(false);
});
