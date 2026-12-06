// One case per account kind: a stated range clamps into its bounds, a stated flag rides the value it was given,
// and a knob the resolved capability does not state is refused by name and never sent. That last gate is what
// keeps a preset from reaching a knob the model never declared, whatever the knob's kind.
// @subject packages/inference/src/plan/request.ts

import { WARNING_CODE } from "@orb/contracts/inference";
import { resolveChat } from "@orb/inference";
import { makeGenerationCapability, makeGenerationRead, makeOutputRoute } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

test("a stated range clamps the preset value into the bounds the capability holds", () => {
  const resolved = resolveChat({ topK: 100 }, makeGenerationRead(makeGenerationCapability({ sampling: { topK: { min: 1, max: 64 } } })), {
    route: makeOutputRoute(),
  });
  expect(resolved.sampling).toEqual({ topK: 64 });
  expect(resolved.warnings).toEqual([]);
});

test("a stated flag rides the value it was given, since there is no bounds pair to clamp it into", () => {
  const resolved = resolveChat({ seed: 4242 }, makeGenerationRead(makeGenerationCapability({ sampling: { seed: true } })), { route: makeOutputRoute() });
  expect(resolved.sampling).toEqual({ seed: 4242 });
  expect(resolved.warnings).toEqual([]);
});

test("a knob the capability does not state is refused by name and never reaches the resolved sampling", () => {
  const resolved = resolveChat({ bannedStrings: ["as an AI"] }, makeGenerationRead(makeGenerationCapability({ sampling: { seed: true } })), {
    route: makeOutputRoute(),
  });
  expect(resolved.sampling.bannedStrings).toBeUndefined();
  expect(resolved.warnings).toContainEqual({
    code: WARNING_CODE.samplingKnobDropped,
    knob: "bannedStrings",
    message: expect.stringContaining("bannedStrings"),
  });
});
