// @subject packages/inference/src/plan/request.ts
// A preset stored with the retired quality dial resolves, once lifted, with no effort or temperature of its own: the model's defaults stand.
import { DEFAULT_PROMPT_CONFIG, parsePromptConfig } from "@orb/contracts/preset";
import { resolveChat } from "@orb/inference";
import { makeGenerationCapability, makeGenerationRead, makeOutputRoute } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

// The last version that stored the quality dial: the v8 to v9 lift retired it, and every later lift runs after it. A historic
// version is a fixed number, never one counted back from the current version, which moves.
const STORED_WITH_QUALITY = 8;

test("a lifted deep preset states neither knob, so the turn runs at the model's own effort and temperature", () => {
  const params = parsePromptConfig({ ...DEFAULT_PROMPT_CONFIG, schemaVersion: STORED_WITH_QUALITY, params: { quality: "deep" } }).params;
  const capability = makeGenerationCapability({
    reasoning: { mode: "effort", enabled: true, effortLevels: ["minimal", "low", "medium", "high"] },
    sampling: { temperature: { min: 0, max: 2 } },
  });
  const knobs = resolveChat(params, makeGenerationRead(capability), { posture: "chat", route: makeOutputRoute() });
  expect(params).toEqual({});
  expect([knobs.reasoning.effort, knobs.sampling.temperature]).toEqual([undefined, undefined]);
  expect(knobs.warnings).toEqual([]);
});
