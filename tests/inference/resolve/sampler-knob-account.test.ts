// One case per account kind: a stated range clamps into its bounds and says so, a stated flag rides the value it was given,
// and a knob the resolved capability does not state is refused by name and never sent. That last gate is what
// keeps a preset from reaching a knob the model never declared, whatever the knob's kind.
// @subject packages/inference/src/plan/request.ts

import { WARNING_CODE, WHOLE_CONTEXT_WINDOW } from "@orb/contracts/inference";
import { resolveChat } from "@orb/inference";
import { makeGenerationCapability, makeGenerationRead, makeOutputRoute } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

test("a stated range clamps the preset value into the bounds the capability holds, naming the knob and the value that rode", () => {
  const capability = makeGenerationRead(makeGenerationCapability({ sampling: { topK: { min: 1, max: 64 } } }));
  const resolved = resolveChat({ topK: 100 }, capability, { route: makeOutputRoute() });
  expect(resolved.sampling).toEqual({ topK: 64 });
  expect(resolved.warnings).toEqual([{ code: WARNING_CODE.samplingKnobClamped, knob: "topK", value: 64, message: expect.stringContaining("topK") }]);
  // Control: a value inside the bounds rides as stated and raises nothing.
  const inside = resolveChat({ topK: 40 }, capability, { route: makeOutputRoute() });
  expect(inside.sampling).toEqual({ topK: 40 });
  expect(inside.warnings).toEqual([]);
});

test("an off or special value holds a meaning, not a point on the range, so the clamp leaves it for the server's spelling", () => {
  const capability = makeGenerationRead(makeGenerationCapability({ sampling: { repetitionPenaltyRange: { min: 0, max: 8192 } } }));
  const resolved = resolveChat({ repetitionPenaltyRange: WHOLE_CONTEXT_WINDOW }, capability, { route: makeOutputRoute() });
  expect(resolved.sampling).toEqual({ repetitionPenaltyRange: WHOLE_CONTEXT_WINDOW });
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
