// A preset's stop list is clipped to the route's stated maximum with one `partial` warning, so a list a vendor
// would answer with a 400 goes out as the first N it accepts. A list inside the ceiling, or a model that states no
// ceiling, rides whole and warns of nothing.
// @subject packages/inference/src/plan/request.ts

import { emittedWarningSchema, WARNING_CODE } from "@orb/contracts/inference";
import { resolveChat } from "@orb/inference";
import { makeGenerationCapability, makeGenerationRead, makeOutputRoute } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const SEQUENCES = ["\nUser:", "\nAssistant:", "###", "END", "\nSystem:", "---"];

test("a stop list past the stated ceiling keeps the first ceiling entries and names the rest in one partial warning", () => {
  const resolved = resolveChat({ stop: SEQUENCES }, makeGenerationRead(makeGenerationCapability({ sampling: { stop: true }, maxStopSequences: 4 })), {
    route: makeOutputRoute(),
  });
  expect(resolved.sampling.stop).toEqual(SEQUENCES.slice(0, 4));
  expect(resolved.warnings).toEqual([
    {
      code: WARNING_CODE.samplingKnobDropped,
      knob: "stop",
      partial: { dropped: 2, sent: 4 },
      message: expect.stringContaining("at most 4 stop sequences"),
    },
  ]);
  // The clip's warning is wire-legal: `partial` rides only the code whose detail schema declares it.
  expect(emittedWarningSchema.parse(resolved.warnings[0])).toBeDefined();
});

test("a stop list inside the ceiling rides whole and warns of nothing", () => {
  const resolved = resolveChat(
    { stop: SEQUENCES.slice(0, 4) },
    makeGenerationRead(makeGenerationCapability({ sampling: { stop: true }, maxStopSequences: 4 })),
    { route: makeOutputRoute() },
  );
  expect(resolved.sampling.stop).toEqual(SEQUENCES.slice(0, 4));
  expect(resolved.warnings).toEqual([]);
});

test("a model that states no ceiling sends every sequence it was given", () => {
  const resolved = resolveChat({ stop: SEQUENCES }, makeGenerationRead(makeGenerationCapability({ sampling: { stop: true } })), { route: makeOutputRoute() });
  expect(resolved.sampling.stop).toEqual(SEQUENCES);
  expect(resolved.warnings).toEqual([]);
});
