// @subject packages/inference-next/src/capability/synthesize.ts
// The fold's rules that are not the record's: a declaration that overrides a dated measurement says so, a catalog's
// effort spelling cannot unseat a stated budget mode, the input cap derives only from two stated halves that leave room,
// an embedder and a reranker fold their tiers in order, and a reranker's pair window is never below its minimum.
import type { Capability } from "@orb/contracts/inference";
import { capabilityOverrideSchema, EMBEDDING_FLOOR, RERANK_MIN_WINDOW_TOKENS, WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { valuesOf, winnerAt } from "#inference-next/capability/record.ts";
import type { Evidence } from "#inference-next/capability/synthesize.ts";
import { synthesizeCapability } from "#inference-next/capability/synthesize.ts";

const WINDOW = 200_000;
const CAP = 64_000;

function generationOf(capability: Capability): Extract<Capability, { readonly kind: "generation" }>["generation"] {
  if (capability.kind !== "generation") {
    throw new Error("expected a generation capability");
  }
  return capability.generation;
}

test("a declared field a dated measurement also states is a warning naming the field", () => {
  const measured = capabilityOverrideSchema.parse({ generation: { sampling: {} } });
  const declared = { generation: { sampling: { temperature: { min: 0, max: 1 } }, context: { window: WINDOW } } };
  const { warnings } = synthesizeCapability("generation", { measured: [measured], declared, catalogRead: false });
  expect(warnings).toEqual([
    { code: WARNING_CODE.declaredOverridesMeasured, field: "sampling", message: "declared.sampling overrides a dated measurement on this model" },
  ]);
  // The control: with no measurement there is nothing to override.
  expect(synthesizeCapability("generation", { declared, catalogRead: false }).warnings).toEqual([]);
});

test("a catalog's effort spelling on a token-budget route cannot unseat a stated budget mode", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { reasoning: { mode: "budget", enabled: true } } });
  const advertised: Evidence["advertised"] = { reasoning: { mode: "effort", enabled: true, supportsMaxTokens: true } };
  const kept = synthesizeCapability("generation", { curated: [curated], advertised, catalogRead: true });
  expect(generationOf(valuesOf(kept.record)).reasoning).toEqual({ mode: "budget", enabled: true, supportsMaxTokens: true });
  // The control: a catalog that does not say the route takes a budget states the mode.
  const replaced = synthesizeCapability("generation", { curated: [curated], advertised: { reasoning: { mode: "effort", enabled: true } }, catalogRead: true });
  expect(generationOf(valuesOf(replaced.record)).reasoning.mode).toBe("effort");
});

test("an explicit input cap outranks the pair arithmetic, and a pair with no room derives nothing", () => {
  const marked = capabilityOverrideSchema.parse({
    generation: { context: { window: WINDOW, inputDerived: true }, output: { maxTokens: { min: 1, max: CAP } } },
  });
  const explicit = capabilityOverrideSchema.parse({ generation: { context: { maxInputTokens: 1000 } } });
  const stated = synthesizeCapability("generation", { curated: [marked], measured: [explicit], catalogRead: false }).record;
  expect(generationOf(valuesOf(stated)).context).toEqual({ window: WINDOW, maxInputTokens: 1000 });

  const full = capabilityOverrideSchema.parse({ generation: { context: { window: CAP, inputDerived: true }, output: { maxTokens: { min: 1, max: CAP } } } });
  const roomless = synthesizeCapability("generation", { curated: [full], catalogRead: false }).record;
  expect(generationOf(valuesOf(roomless)).context).toEqual({ window: CAP });

  // The control: one token of room derives a one-token cap.
  const room = capabilityOverrideSchema.parse({
    generation: { context: { window: CAP + 1, inputDerived: true }, output: { maxTokens: { min: 1, max: CAP } } },
  });
  const derived = synthesizeCapability("generation", { curated: [room], catalogRead: false }).record;
  expect(generationOf(valuesOf(derived)).context).toEqual({ window: CAP + 1, maxInputTokens: 1, inputDerived: true });
});

test("a guessed output cap derives no input cap", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { context: { window: WINDOW, inputDerived: true } } });
  const { record } = synthesizeCapability("generation", { curated: [curated], catalogRead: false });
  expect(generationOf(valuesOf(record)).context).toEqual({ window: WINDOW });
});

test("an embedder folds each tier over the floor, and a stated width is no guess", () => {
  const curated = capabilityOverrideSchema.parse({ embedding: { dims: 1536, maxInputTokens: 8191 } });
  const declared = { embedding: { dims: 512 } };
  const { record } = synthesizeCapability("embedding", { curated: [curated], declared, catalogRead: false });
  const { windowEstimated: _guessedWindow, ...floor } = EMBEDDING_FLOOR;
  expect(valuesOf(record)).toStrictEqual({ kind: "embedding", embedding: { ...floor, dims: 512, maxInputTokens: 8191 } });
  if (record.kind !== "embedding") {
    throw new Error("an embedding fold wrote another kind");
  }
  expect(winnerAt(record, ["dims"])).toMatchObject({ source: "declared", outcome: "stated" });
  // The control: the floor alone is a guessed width and a guessed window.
  expect(valuesOf(synthesizeCapability("embedding", { catalogRead: false }).record)).toEqual({
    kind: "embedding",
    embedding: { ...EMBEDDING_FLOOR, dimsEstimated: true },
  });
});

test("a reranker's pair window is raised to its minimum, and a raised guess stays a guess", () => {
  const stated = synthesizeCapability("rerank", { advertised: { maxInputTokens: 8 }, catalogRead: true }).record;
  expect(valuesOf(stated)).toMatchObject({ kind: "rerank", rerank: { maxInputTokens: RERANK_MIN_WINDOW_TOKENS } });
  expect(valuesOf(stated)).not.toMatchObject({ rerank: { windowEstimated: true } });
  if (stated.kind !== "rerank") {
    throw new Error("a rerank fold wrote another kind");
  }
  expect(winnerAt(stated, ["maxInputTokens"])).toMatchObject({ source: "rerank-min-window", outcome: "stated" });

  const guessed = synthesizeCapability("rerank", { advertised: { maxInputTokens: 8, windowEstimated: true }, catalogRead: true }).record;
  expect(valuesOf(guessed)).toMatchObject({ kind: "rerank", rerank: { maxInputTokens: RERANK_MIN_WINDOW_TOKENS, windowEstimated: true } });

  // The control: a window exactly at the minimum is the source's own.
  const exact = synthesizeCapability("rerank", { advertised: { maxInputTokens: RERANK_MIN_WINDOW_TOKENS }, catalogRead: true }).record;
  expect(exact.kind === "rerank" ? winnerAt(exact, ["maxInputTokens"]) : undefined).toMatchObject({ source: "advertised" });
});
