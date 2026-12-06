// @subject packages/client/src/features/credentials/lib/connection-explain-model.ts
// The explain block names, for each row, the source of the fact whose value the row shows, so one page never prints a
// value from one leaf beside another leaf's source. A guessed row says so, in the row's own note.

import { TOKEN_COUNT_WORDS } from "@orb/client/lib";
import type { CapabilityExplanation, FactSource, RouteKey } from "@orb/contracts/inference";
import { modelIdSchema, providerIdSchema } from "@orb/contracts/inference";
import type { MakeFactsOptions } from "@orb/testkit/iso";
import { makeCapability, makeCapabilityFacts, makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { countMechanismLine, explainRows } from "#client/features/credentials/lib/connection-explain-model.ts";
import { CONNECTION_EXPLAIN_ASSUMED, CONNECTION_EXPLAIN_SOURCES, FACT_NAMES } from "#client/features/credentials/lib/credentials-names.ts";

const ROUTE: RouteKey = { provider: providerIdSchema.parse("vllm"), wire: "openai-compat", api: null, nativeChat: null, samplerEnvelope: null };
const FLOOR_REASONING = makeGenerationCapability().reasoning;
const STATED: FactSource = "advertised";
const GUESSING: FactSource = "kind-floor";

function explanationOf(overrides: Parameters<typeof makeGenerationCapability>[0], options: MakeFactsOptions): CapabilityExplanation {
  const capability = makeCapability(makeGenerationCapability(overrides));
  return {
    task: "chat",
    model: modelIdSchema.parse("own-model"),
    api: null,
    capability,
    countMechanism: "quad-chars",
    route: ROUTE,
    facts: makeCapabilityFacts(capability, { source: STATED, ...options }),
  };
}

function reasoningRow(
  overrides: Parameters<typeof makeGenerationCapability>[0],
  options: MakeFactsOptions,
): { source: string; value: string; note: string | undefined } {
  const row = explainRows(explanationOf(overrides, options)).find((candidate) => candidate.id === "reasoning");
  if (row === undefined) {
    throw new Error("the explain block draws no thinking row");
  }
  return row;
}

test("a model that thinks shows its dial, and the row's source is the dial's, not the switch's", () => {
  const row = reasoningRow({ reasoning: { ...FLOOR_REASONING, enabled: true, mode: "adaptive" } }, { estimated: [{ keys: ["reasoning", "mode"] }] });
  expect(row.value).toBe("adaptive");
  expect(row.source).toBe(CONNECTION_EXPLAIN_SOURCES[GUESSING]);
  expect(row.note).toContain(CONNECTION_EXPLAIN_ASSUMED);
});

test("a model that does not think shows the switch's own word, source and guess note", () => {
  const guessed = reasoningRow({ reasoning: { ...FLOOR_REASONING, enabled: false } }, { estimated: [{ keys: ["reasoning", "enabled"] }] });
  expect(guessed.source).toBe(CONNECTION_EXPLAIN_SOURCES[GUESSING]);
  expect(guessed.note).toContain(CONNECTION_EXPLAIN_ASSUMED);
  // The control: a stated switch reads its own source and carries no guess note.
  const stated = reasoningRow({ reasoning: { ...FLOOR_REASONING, enabled: false } }, {});
  expect(stated.source).toBe(CONNECTION_EXPLAIN_SOURCES[STATED]);
  expect(stated.note ?? "").not.toContain(CONNECTION_EXPLAIN_ASSUMED);
});

// The window's home is the Advanced tier's row, where it is overridden and where it names its source; a second display
// here is a second place to keep in step.
test("the summary leaves the context window to its fact row, guessed or stated", () => {
  for (const estimated of [[{ keys: ["context", "window"] as const }], []]) {
    const names = explainRows(explanationOf({ context: { window: 8192 } }, { estimated })).map((row) => row.name);
    expect(names).not.toContain(FACT_NAMES.contextWindow);
    // The control: the reply cap beside it still has its line.
    expect(names).toContain(FACT_NAMES.maxOutput);
  }
});

test("the count line reads the table the readouts read", () => {
  const explanation = explanationOf({}, {});
  for (const countMechanism of ["endpoint", "quad-chars"] as const) {
    const { name, value, note } = countMechanismLine({ ...explanation, countMechanism });
    expect(name).toBe(FACT_NAMES.tokenCounts);
    expect(value).toBe(TOKEN_COUNT_WORDS[countMechanism].label);
    expect(note).toBe(TOKEN_COUNT_WORDS[countMechanism].note);
  }
});
