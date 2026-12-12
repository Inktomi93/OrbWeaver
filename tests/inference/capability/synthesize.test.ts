// @subject packages/inference/src/capability/synthesize.ts
// The fold's rules that are not the record's: a declaration that overrides a dated measurement says so, a catalog's
// effort spelling cannot unseat a stated budget mode, the input cap derives only from two stated halves that leave room,
// an embedder and a reranker fold their tiers in order, and a reranker's pair window is never below its minimum.
import type { Capability } from "@orb/contracts/inference";
import { capabilityOverrideSchema, EMBEDDING_FLOOR, RERANK_MIN_WINDOW_TOKENS, WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { valuesOf, winnerAt } from "#inference/capability/record.ts";
import { advertisedFromGoogle } from "#inference/capability/sources/advertised/google.ts";
import { synthesizeCapability } from "#inference/capability/synthesize.ts";
import type { Evidence } from "#inference/contract/capability.ts";

const WINDOW = 200_000;
const CAP = 64_000;

function generationOf(capability: Capability): Extract<Capability, { readonly kind: "generation" }>["generation"] {
  if (capability.kind !== "generation") {
    throw new Error("expected a generation capability");
  }
  return capability.generation;
}

test("a declared fact a dated measurement also states is a warning naming the fact by its keys", () => {
  const measured = capabilityOverrideSchema.parse({ generation: { sampling: {} } });
  const declared = [{ generation: { sampling: { temperature: { min: 0, max: 1 } }, context: { window: WINDOW } } }];
  const { warnings } = synthesizeCapability("generation", { measured: [measured], declared, catalogRead: false });
  expect(warnings).toEqual([
    { code: WARNING_CODE.declaredOverridesMeasured, leaf: ["sampling"], message: "declared sampling overrides a dated measurement on this model" },
  ]);
  // The control: with no measurement there is nothing to override.
  expect(synthesizeCapability("generation", { declared, catalogRead: false }).warnings).toEqual([]);
});

test("the overlap is leaf by leaf: a declared window beside a measured input cap overrides nothing", () => {
  const declared = [{ generation: { context: { window: WINDOW } } }];
  const inputCap = capabilityOverrideSchema.parse({ generation: { context: { maxInputTokens: 1000 } } });
  expect(synthesizeCapability("generation", { measured: [inputCap], declared, catalogRead: false }).warnings).toEqual([]);
  // The same block key with the same leaf measured is the override, named by the leaf's keys.
  const window = capabilityOverrideSchema.parse({ generation: { context: { window: 100_000 } } });
  expect(synthesizeCapability("generation", { measured: [window], declared, catalogRead: false }).warnings).toMatchObject([
    { code: WARNING_CODE.declaredOverridesMeasured, leaf: ["context", "window"] },
  ]);
});

test("a catalog's effort spelling on a token-budget route cannot unseat a stated budget mode", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { reasoning: { mode: "budget", enabled: true } } });
  const advertised: Evidence["advertised"] = {
    kind: "generation",
    patch: { reasoning: { mode: "effort", enabled: true, supportsMaxTokens: true } },
    guesses: [],
  };
  const kept = synthesizeCapability("generation", { curated: [curated], advertised, catalogRead: true });
  expect(generationOf(valuesOf(kept.record)).reasoning).toEqual({ mode: "budget", enabled: true, supportsMaxTokens: true });
  // The control: a catalog that does not say the route takes a budget states the mode.
  const replaced = synthesizeCapability("generation", {
    curated: [curated],
    advertised: { kind: "generation", patch: { reasoning: { mode: "effort", enabled: true } }, guesses: [] },
    catalogRead: true,
  });
  expect(generationOf(valuesOf(replaced.record)).reasoning.mode).toBe("effort");
});

test("an explicit input cap outranks the pair arithmetic, and a pair with no room derives nothing", () => {
  const marked = capabilityOverrideSchema.parse({
    generation: { context: { window: WINDOW }, output: { maxTokens: { min: 1, max: CAP } } },
    derive: ["input-limit"],
  });
  const explicit = capabilityOverrideSchema.parse({ generation: { context: { maxInputTokens: 1000 } } });
  const stated = synthesizeCapability("generation", { curated: [marked], measured: [explicit], catalogRead: false }).record;
  expect(generationOf(valuesOf(stated)).context).toEqual({ window: WINDOW, maxInputTokens: 1000 });

  const full = capabilityOverrideSchema.parse({
    generation: { context: { window: CAP }, output: { maxTokens: { min: 1, max: CAP } } },
    derive: ["input-limit"],
  });
  const roomless = synthesizeCapability("generation", { curated: [full], catalogRead: false }).record;
  expect(generationOf(valuesOf(roomless)).context).toEqual({ window: CAP });

  // The control: one token of room derives a one-token cap.
  const room = capabilityOverrideSchema.parse({
    generation: { context: { window: CAP + 1 }, output: { maxTokens: { min: 1, max: CAP } } },
    derive: ["input-limit"],
  });
  const derived = synthesizeCapability("generation", { curated: [room], catalogRead: false }).record;
  expect(generationOf(valuesOf(derived)).context).toEqual({ window: CAP + 1, maxInputTokens: 1 });
  expect(derived.kind === "generation" ? winnerAt(derived, ["context", "maxInputTokens"]) : undefined).toMatchObject({
    source: "input-limit",
    outcome: "stated",
    value: 1,
  });
});

test("a guessed output cap derives no input cap", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { context: { window: WINDOW } }, derive: ["input-limit"] });
  const { record } = synthesizeCapability("generation", { curated: [curated], catalogRead: false });
  expect(generationOf(valuesOf(record)).context).toEqual({ window: WINDOW });
});

test("an embedder folds each tier over the floor, and a stated width is no guess", () => {
  const curated = capabilityOverrideSchema.parse({ embedding: { dims: 1536, maxInputTokens: 8191 } });
  const declared = [{ embedding: { dims: 512 } }];
  const { record } = synthesizeCapability("embedding", { curated: [curated], declared, catalogRead: false });
  expect(valuesOf(record)).toStrictEqual({ kind: "embedding", embedding: { ...EMBEDDING_FLOOR, dims: 512, maxInputTokens: 8191 } });
  if (record.kind !== "embedding") {
    throw new Error("an embedding fold wrote another kind");
  }
  expect(winnerAt(record, ["dims"])).toMatchObject({ source: "declared", outcome: "stated" });
  // The control: the floor alone is a guessed width and a guessed window.
  const floor = synthesizeCapability("embedding", { catalogRead: false }).record;
  if (floor.kind !== "embedding") {
    throw new Error("an embedding fold wrote another kind");
  }
  expect([winnerAt(floor, ["dims"])?.outcome, winnerAt(floor, ["maxInputTokens"])?.outcome]).toEqual(["estimated", "estimated"]);
});

test("a reranker's pair window is raised to its minimum, and a raised guess stays a guess", () => {
  const stated = synthesizeCapability("rerank", { advertised: { kind: "rerank", patch: { maxInputTokens: 8 }, guesses: [] }, catalogRead: true }).record;
  expect(valuesOf(stated)).toMatchObject({ kind: "rerank", rerank: { maxInputTokens: RERANK_MIN_WINDOW_TOKENS } });
  if (stated.kind !== "rerank") {
    throw new Error("a rerank fold wrote another kind");
  }
  expect(winnerAt(stated, ["maxInputTokens"])).toMatchObject({ source: "rerank-min-window", outcome: "stated" });

  const guessed = synthesizeCapability("rerank", {
    advertised: { kind: "rerank", patch: { maxInputTokens: 8 }, guesses: [{ keys: ["maxInputTokens"] }] },
    catalogRead: true,
  }).record;
  expect(valuesOf(guessed)).toMatchObject({ kind: "rerank", rerank: { maxInputTokens: RERANK_MIN_WINDOW_TOKENS } });
  expect(guessed.kind === "rerank" ? winnerAt(guessed, ["maxInputTokens"]) : undefined).toMatchObject({
    source: "rerank-min-window",
    outcome: "estimated",
  });

  // The control: a window exactly at the minimum is the source's own.
  const exact = synthesizeCapability("rerank", {
    advertised: { kind: "rerank", patch: { maxInputTokens: RERANK_MIN_WINDOW_TOKENS }, guesses: [] },
    catalogRead: true,
  }).record;
  expect(exact.kind === "rerank" ? winnerAt(exact, ["maxInputTokens"]) : undefined).toMatchObject({ source: "advertised" });
});

test("a Gemini list that says a model thinks never folds enabled over a row that allows no thinking mode", () => {
  const folded = (curated: ReturnType<typeof capabilityOverrideSchema.parse>[]): { readonly mode: string; readonly enabled: boolean } => {
    const patch = advertisedFromGoogle({ contextLength: null, google: { thinking: true } }, curated);
    const { record } = synthesizeCapability("generation", {
      curated,
      advertised: { kind: "generation", patch, guesses: [] },
      catalogRead: true,
    });
    const { mode, enabled } = generationOf(valuesOf(record)).reasoning;
    return { mode, enabled };
  };
  const row = (mode: "none" | "budget"): ReturnType<typeof capabilityOverrideSchema.parse> =>
    capabilityOverrideSchema.parse({ generation: { reasoning: { mode, enabled: mode !== "none", ...(mode === "none" ? { replay: "none" } : {}) } } });
  // A row that names no thinking mode, and one that names none, leave the cell off: the list's flag cannot name a mode.
  expect(folded([row("none")])).toEqual({ mode: "none", enabled: false });
  expect(folded([])).toEqual({ mode: "none", enabled: false });
  // The control: a row that allows a mode takes the list's word that the model thinks.
  expect(folded([row("budget")])).toEqual({ mode: "budget", enabled: true });
});
