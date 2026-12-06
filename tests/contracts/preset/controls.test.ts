// @subject packages/contracts/src/preset/controls.ts
// The preset control registry decides what a background task takes from its preset (D304) and which stored values a
// generation drops on a model that cannot use them (D68). A chat-only sampler, a reasoning carry rung and the
// `advanced` group never reach a role; the Reasoning switch and the effort level are separate capability questions on
// one field.
import type { GenerationCapability } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { rolePresetParamsOf, statedOnRoutes, statesKnob } from "@orb/contracts/preset";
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
  quality: "deep",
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
    quality: "deep",
    advanced: { squashSystemMessages: true },
  });
});
