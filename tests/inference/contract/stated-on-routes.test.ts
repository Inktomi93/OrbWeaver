// @subject packages/inference/src/contract/resolved.ts
// A generation drops every stored value no offered route's model takes (D68), and keeps app settings. The Reasoning
// switch and the effort level are separate capability questions on one field: a stored off rides only where the switch
// exists, and a stored level rides on a route that takes an effort.
import type { GenerationCapability } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { statedOnRoutes } from "#inference/contract/resolved.ts";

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

// An effort model that may switch reasoning off, and one that always reasons.
const SWITCHABLE: GenerationCapability = makeGenerationCapability({
  sampling: { temperature: { min: 0, max: 2 } },
  reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "high"] },
});
const MANDATORY: GenerationCapability = { ...SWITCHABLE, reasoning: { ...SWITCHABLE.reasoning, mandatory: true } };

// Opus 4.5's shape: extended thinking only, with an effort that rides beside the budget.
const BESIDE_BUDGET: GenerationCapability = makeGenerationCapability({
  reasoning: {
    mode: "budget",
    enabled: true,
    budgetRange: { min: 1024, max: 63_000 },
    effortLevels: ["low", "medium", "high", "max"],
    budgetEffortLevels: ["low", "medium", "high"],
  },
});

// Sonnet 4.5's shape: extended thinking only, and no effort rides beside the budget.
const BUDGET_ONLY: GenerationCapability = makeGenerationCapability({
  reasoning: { mode: "budget", enabled: true, budgetRange: { min: 1024, max: 63_000 } },
});

test("a stored off rides only where the Reasoning switch exists, and a stored level rides on both", () => {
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

test("a stored effort drops on a budget model that takes none beside its budget, and rides where the model takes it", () => {
  expect(statedOnRoutes({ effort: "high", temperature: 1 }, [BUDGET_ONLY])).not.toHaveProperty("effort");
  // Control: a route that does take the effort keeps it, and a chosen off survives on the budget model.
  expect(statedOnRoutes({ effort: "high" }, [BUDGET_ONLY, BESIDE_BUDGET])).toMatchObject({ effort: "high" });
  expect(statedOnRoutes({ effort: "none" }, [BUDGET_ONLY])).toMatchObject({ effort: "none" });
});
