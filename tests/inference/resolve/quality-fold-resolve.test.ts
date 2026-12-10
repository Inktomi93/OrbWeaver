// @subject packages/inference/src/plan/request.ts
// A preset stored with the retired quality dial resolves, once lifted, with no effort or temperature of its own: the model's defaults stand.
import { DEFAULT_PROMPT_CONFIG, parsePromptConfig } from "@orb/contracts/preset";
import { resolveChat } from "@orb/inference";
import { makeGenerationCapability, makeGenerationRead, makeOutputRoute } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const V8 = 8;

test("a lifted deep preset states neither knob, so the turn runs at the model's own effort and temperature", () => {
  const params = parsePromptConfig({ ...DEFAULT_PROMPT_CONFIG, schemaVersion: V8, params: { quality: "deep" } }).params;
  const capability = makeGenerationCapability({
    reasoning: { mode: "effort", enabled: true, effortLevels: ["minimal", "low", "medium", "high"] },
    sampling: { temperature: { min: 0, max: 2 } },
  });
  const knobs = resolveChat(params, makeGenerationRead(capability), { posture: "chat", route: makeOutputRoute() });
  expect(params).toEqual({});
  expect([knobs.reasoning.effort, knobs.sampling.temperature]).toEqual([undefined, undefined]);
  expect(knobs.warnings).toEqual([]);
});
