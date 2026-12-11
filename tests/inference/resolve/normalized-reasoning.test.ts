import { WARNING_CODE } from "@orb/contracts/inference";
import { effectiveKnobReadings, resolveChat } from "@orb/inference";
import { makeGenerationCapability, makeGenerationRead, makeOutputRoute } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

test("the funnel drops all active-only knobs on explicit off", () => {
  const capability = makeGenerationRead(
    makeGenerationCapability({
      reasoning: { mode: "budget", enabled: true, effortLevels: ["high"], displayModes: ["summarized"] },
    }),
  );
  const { reasoning } = resolveChat({ effort: "none", thinkingBudgetTokens: 1024, thinkingDisplay: "summarized" }, capability, { route: makeOutputRoute() });
  expect(reasoning).toEqual({ mode: "budget", enabled: false, offChosen: true, offMode: "disabled" });
});

test("enabled reasoning keeps unknown budgets and effort optional, and adaptive never leaks a supplied budget", () => {
  const budget = resolveChat({ effort: "high" }, makeGenerationRead(makeGenerationCapability({ reasoning: { mode: "budget", enabled: true } })), {
    route: makeOutputRoute(),
  }).reasoning;
  expect(budget).toEqual({ mode: "budget", enabled: true });
  const adaptive = resolveChat(
    { effort: "high", thinkingBudgetTokens: 1024 },
    makeGenerationRead(makeGenerationCapability({ reasoning: { mode: "adaptive", enabled: true, effortLevels: ["high"] } })),
    { route: makeOutputRoute() },
  );
  expect(adaptive.reasoning).toEqual({ mode: "adaptive", enabled: true, effort: "high" });
  expect(adaptive.warnings).toContainEqual(expect.objectContaining({ code: WARNING_CODE.adaptiveBudgetDropped }));
});

test("Reasoning on with no effort sends an off-by-default effort model's default effort, and the readout reads it as sent", () => {
  const capability = makeGenerationRead(
    makeGenerationCapability({
      reasoning: { mode: "effort", enabled: true, defaultEnabled: false, defaultEffort: "medium", effortLevels: ["low", "medium", "high"] },
    }),
  );
  const resolved = resolveChat({}, capability, { route: makeOutputRoute() });
  expect(resolved.reasoning).toEqual({ mode: "effort", enabled: true, effort: "medium" });
  expect(effectiveKnobReadings({}, capability.generation, resolved).effort).toEqual({ value: "medium", provenance: "modelDefault" });
  expect(resolveChat({ effort: "none" }, capability, { route: makeOutputRoute() }).reasoning).toMatchObject({ enabled: false, offChosen: true });
});

test("Reasoning on with no effort on an off-by-default budget model resolves to thinking sent, with a budget", () => {
  const capability = makeGenerationRead(
    makeGenerationCapability({ reasoning: { mode: "budget", enabled: true, defaultEnabled: false, budgetRange: { min: 1024, max: 63_000 } } }),
  );
  const resolved = resolveChat({}, capability, { route: makeOutputRoute() });
  expect(resolved.reasoning).toMatchObject({ mode: "budget", enabled: true });
  // The readout reads the thinking budget as sent, from the model's own range.
  expect(effectiveKnobReadings({}, capability.generation, resolved).thinkingBudgetTokens).toEqual({
    value: expect.any(Number),
    provenance: "modelDefault",
  });
  expect(resolveChat({ effort: "none" }, capability, { route: makeOutputRoute() }).reasoning).toMatchObject({ enabled: false, offChosen: true });
});

test("unsupported reasoning carries no invented off spelling", () => {
  expect(resolveChat({ effort: "none" }, makeGenerationRead(makeGenerationCapability()), { route: makeOutputRoute() }).reasoning).toEqual({
    mode: "none",
    enabled: false,
  });
});
