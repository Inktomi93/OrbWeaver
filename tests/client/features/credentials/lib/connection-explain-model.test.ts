// @subject packages/client/src/features/credentials/lib/connection-explain-model.ts
// The explain block names, for each row, the source of the fact whose value the row shows, so one page never prints a
// value from one leaf beside another leaf's source. A guessed row says so, in the row's own note. The walk names a fact
// as the editor's row does, or by its keys where the editor draws no row.

import { declaredRouteLabel, factRowId, TOKEN_COUNT_WORDS, UNMEASURED_CAUSE_WORDS } from "@orb/client/lib";
import type { CapabilityExplanation, FactSource, RouteKey } from "@orb/contracts/inference";
import { modelIdSchema, providerIdSchema, VLLM_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { MakeFactsOptions } from "@orb/testkit/iso";
import { makeCapability, makeCapabilityFacts, makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { countMechanismLine, explainLeaves, explainRows, resolvedForLines } from "#client/features/credentials/lib/connection-explain-model.ts";
import { FACT_NAMES } from "#client/features/credentials/lib/credentials-names.ts";

const ROUTE: RouteKey = {
  provider: providerIdSchema.parse(VLLM_PROVIDER_ID),
  wire: WIRE.openaiCompat,
  api: null,
  path: null,
  nativeChat: null,
  samplerEnvelope: null,
};
const STATED: FactSource = "advertised";

function explanationOf(overrides: Parameters<typeof makeGenerationCapability>[0], options: MakeFactsOptions): CapabilityExplanation {
  const capability = makeCapability(makeGenerationCapability(overrides));
  return {
    model: modelIdSchema.parse("own-model"),
    capability,
    countMechanism: "quad-chars",
    unmeasured: [],
    route: ROUTE,
    facts: makeCapabilityFacts(capability, { source: STATED, ...options }),
  };
}

// The window's home is the Advanced tier's row, where it is overridden and where it names its source; a second display
// here is a second place to keep in step.
test("the summary leaves the context window to its fact row, guessed or stated", () => {
  for (const estimated of [[{ keys: ["context", "window"] as const }], []]) {
    const names = explainRows(explanationOf({ context: { window: 8192 } }, { estimated })).map((row) => row.name);
    expect(names).not.toContain(FACT_NAMES.contextWindow);
    // The reply cap is the Advanced tier's row too, so the summary leaves it there; the control: the samplers keep their line.
    expect(names).not.toContain(FACT_NAMES.maxOutput);
    expect(names).toContain(FACT_NAMES.samplers);
  }
});

test("the count line reads the table the readouts read", () => {
  const explanation = explanationOf({}, {});
  for (const countMechanism of ["endpoint", "quad-chars"] as const) {
    const { name, value, note } = countMechanismLine({ ...explanation, countMechanism, unmeasured: [] });
    expect(name).toBe(FACT_NAMES.tokenCounts);
    expect(value).toBe(TOKEN_COUNT_WORDS[countMechanism].label);
    expect(note).toBe(TOKEN_COUNT_WORDS[countMechanism].note);
  }
});

test("an estimated count names each cause that keeps this connection from measuring, and a measured one names none", () => {
  const explanation = explanationOf({}, {});
  const both = countMechanismLine({ ...explanation, unmeasured: ["no-tokenize-endpoint", "no-server-url"] }).note;
  expect(both).toBe(
    `${TOKEN_COUNT_WORDS["quad-chars"].note} Why: ${UNMEASURED_CAUSE_WORDS["no-tokenize-endpoint"]}, and ${UNMEASURED_CAUSE_WORDS["no-server-url"]}.`,
  );
  expect(countMechanismLine({ ...explanation, countMechanism: "endpoint" }).note).toBe(TOKEN_COUNT_WORDS.endpoint.note);
});

test("the block names the model and the route its facts were resolved for", () => {
  const lines = resolvedForLines(explanationOf({}, {}));
  expect(lines.map(({ name, value }) => [name, value])).toEqual([
    [FACT_NAMES.resolvedModel, "own-model"],
    [FACT_NAMES.resolvedRoute, declaredRouteLabel({ wire: ROUTE.wire, api: ROUTE.api, path: ROUTE.path })],
  ]);
});

// The Purpose note's half of the one name is `connection-capability-fact-model.test.ts`.
test("the explain walk names a fact as its editor row does, and by its keys where the editor draws no row", () => {
  const explanation = explanationOf({ sampling: { temperature: { min: 0, max: 2 } } }, {});
  const walked = explainLeaves(explanation);
  // The window has its editor row, so both name it by the row; the sampler set is the preset's, so both name it by its keys.
  const cases = [
    { leaf: ["context", "window"], name: FACT_NAMES.contextWindow },
    { leaf: ["sampling"], name: factRowId(["sampling"]) },
  ] as const;
  for (const { leaf, name } of cases) {
    expect(walked.find((entry) => entry.id === factRowId(leaf))?.name, leaf.join(".")).toBe(name);
  }
});
