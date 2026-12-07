// @subject packages/inference/src/capability/sources/sibling-route/openrouter.ts
// The sibling-route tier: what the router's catalog states about a model, offered to another route below `curated`.
// Each whitelisted leaf it fills has a case, each leaf it must never take has one, each tier above it outranks it, an
// embedding fold never reads it, and a property holds that no stated value from any tier above ever loses to it.
import type { Capability, EvidenceTier, GenerationCapability, ModelCatalogEntry } from "@orb/contracts/inference";
import { capabilityOverrideSchema, EMBEDDING_FLOOR, GENERATION_FLOOR } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { generationCapabilities } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import { attemptsAt, valuesOf, winnerAt } from "#inference/capability/record.ts";
import { siblingFromOpenRouter } from "#inference/capability/sources/sibling-route/openrouter.ts";
import { synthesizeCapability } from "#inference/capability/synthesize.ts";
import type { Evidence } from "#inference/contract/capability.ts";

const MODEL = "zeta-9-chat";
const WINDOW = 400_000;
const ROUTER_CAP = 96_000;
const HOSTED = { endpointRow: false } as const;
const ENDPOINT = { endpointRow: true } as const;

/** A router catalog row in the shape the persisted snapshot holds. */
function routerRow(overrides: Partial<ModelCatalogEntry> = {}): ModelCatalogEntry {
  return {
    id: `zeta/${MODEL}`,
    name: "Zeta 9 Chat",
    kind: "generation",
    contextLength: WINDOW,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    supportedParameters: ["tools"],
    maxCompletionTokens: ROUTER_CAP,
    reasoning: null,
    ...overrides,
  };
}

function generationOf(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`expected a generation capability, got ${capability.kind}`);
  }
  return capability.generation;
}

type GenerationRecord = Extract<ReturnType<typeof synthesizeCapability>["record"], { readonly kind: "generation" }>;

function foldOf(evidence: Evidence): GenerationRecord {
  const { record } = synthesizeCapability("generation", evidence);
  if (record.kind !== "generation") {
    throw new Error(`a generation fold wrote a ${record.kind} record`);
  }
  return record;
}

test("the window and the input the router states for this exact model fill a silent route, stated, with their source", () => {
  const record = foldOf({ siblingRoute: siblingFromOpenRouter([routerRow()], MODEL, HOSTED), catalogRead: false });
  const generation = generationOf(valuesOf(record));
  expect(generation.context.window).toBe(WINDOW);
  expect(generation.input).toEqual(["text", "image"]);
  expect(winnerAt(record, ["context", "window"])).toMatchObject({ source: "sibling-route", outcome: "stated", value: WINDOW });
  expect(
    attemptsAt(record, ["input"])
      .filter((attempt) => attempt.won)
      .map(({ source, outcome }) => ({ source, outcome })),
  ).toEqual([
    { source: "sibling-route", outcome: "stated" },
    { source: "sibling-route", outcome: "stated" },
    // Video, audio and file: the router leaves each out, so it states each absent.
    { source: "sibling-route", outcome: "absent" },
    { source: "sibling-route", outcome: "absent" },
    { source: "sibling-route", outcome: "absent" },
  ]);
  // The control: with nothing from another route the window is the kind floor's guess.
  const floor = foldOf({ catalogRead: false });
  expect(winnerAt(floor, ["context", "window"])).toMatchObject({ source: "kind-floor", outcome: "estimated", value: GENERATION_FLOOR.context.window });
});

test("a value the router states only under the model's key is a guess, marked as one", () => {
  const record = foldOf({ siblingRoute: siblingFromOpenRouter([routerRow({ id: "zeta/zeta-9.1-chat" })], "zeta-9-1-chat", HOSTED), catalogRead: false });
  const generation = generationOf(valuesOf(record));
  expect(generation.context).toEqual({ window: WINDOW });
  expect(generation.input).toEqual(["text", "image"]);
  expect(winnerAt(record, ["context", "window"])).toMatchObject({ source: "sibling-route", outcome: "estimated", value: WINDOW });
  // Each member the router states under the key is its own guess; the member it leaves out it states absent.
  expect(
    attemptsAt(record, ["input"])
      .filter((attempt) => attempt.won && attempt.source === "sibling-route")
      .map((attempt) => attempt.outcome),
  ).toEqual(["estimated", "estimated", "absent", "absent", "absent"]);
});

test("neither the window nor modalities cross onto an own-server row, whose server alone states what it serves", () => {
  const record = foldOf({ siblingRoute: siblingFromOpenRouter([routerRow()], MODEL, ENDPOINT), catalogRead: false });
  expect(generationOf(valuesOf(record)).context).toEqual({ window: GENERATION_FLOOR.context.window });
  expect(attemptsAt(record, ["context", "window"]).map(({ source, outcome }) => ({ source, outcome }))).toEqual([
    { source: "kind-floor", outcome: "estimated" },
  ]);
  expect(siblingFromOpenRouter([routerRow()], MODEL, ENDPOINT)).toBeUndefined();
  // The control: the same row onto a hosted route carries the window and the input.
  expect(siblingFromOpenRouter([routerRow()], MODEL, HOSTED)).toEqual({ patch: { context: { window: WINDOW }, input: ["text", "image"] }, guesses: [] });
});

test("the output cap is never taken from the router's upstream, and no maximum input is invented", () => {
  const record = foldOf({ siblingRoute: siblingFromOpenRouter([routerRow()], MODEL, HOSTED), catalogRead: false });
  const generation = generationOf(valuesOf(record));
  expect(generation.output.maxTokens).toEqual(GENERATION_FLOOR.output.maxTokens);
  expect(generation.context.maxInputTokens).toBeUndefined();
  expect(attemptsAt(record, ["output", "maxTokens"]).map(({ source, outcome }) => ({ source, outcome }))).toEqual([
    { source: "kind-floor", outcome: "estimated" },
  ]);
  // The control: the row did carry an upstream cap, the sibling's patch carries the window and no output, and the same
  // window reached the record.
  expect(routerRow().maxCompletionTokens).toBe(ROUTER_CAP);
  expect(present(siblingFromOpenRouter([routerRow()], MODEL, HOSTED)).patch).not.toHaveProperty("output");
  expect(generation.context.window).toBe(WINDOW);
});

test("a row with nothing the whitelist takes, an alias, a vector row and an unlisted model state nothing", () => {
  // `vector` is the one modality no chat turn carries, so a row stating only it states nothing.
  expect(siblingFromOpenRouter([routerRow({ contextLength: null, inputModalities: ["vector"] })], MODEL, HOSTED)).toBeUndefined();
  expect(siblingFromOpenRouter([routerRow({ aliasOf: "zeta/zeta-9" })], MODEL, HOSTED)).toBeUndefined();
  expect(siblingFromOpenRouter([routerRow({ kind: "embedding" })], MODEL, HOSTED)).toBeUndefined();
  expect(siblingFromOpenRouter([routerRow()], "zeta-10-chat", HOSTED)).toBeUndefined();
  // A stored row from a list that names no kind is a chat row.
  const { kind: _kind, ...kindless } = routerRow();
  expect(siblingFromOpenRouter([kindless], MODEL, HOSTED)?.patch.context).toEqual({ window: WINDOW });
  // The control: the same row, plain, states the window.
  expect(siblingFromOpenRouter([routerRow()], MODEL, HOSTED)?.patch.context).toEqual({ window: WINDOW });
});

/** The evidence one tier above the sibling states a whole generation value with. A `Record` over the tiers above it, so
 *  a tier joining the ladder fails `tsc` here until it has a case. */
const OUTRANKING: Record<Exclude<EvidenceTier, "sibling-route" | "kind-floor">, (stated: GenerationCapability) => Omit<Evidence, "catalogRead">> = {
  curated: (stated) => ({ curated: [capabilityOverrideSchema.parse({ generation: stated })] }),
  advertised: (stated) => ({ advertised: { kind: "generation", patch: stated, guesses: [] } }),
  measured: (stated) => ({ measured: [capabilityOverrideSchema.parse({ generation: stated })] }),
  declared: (stated) => ({ declared: [{ generation: stated }] }),
};
const TIERS = Object.entries(OUTRANKING).map(([tier, evidence]) => ({ tier, evidence }));

test.each(TIERS)("a $tier window and input outrank the router's statement", ({ tier, evidence }) => {
  const stated = { ...GENERATION_FLOOR, context: { window: 32_000 }, input: ["text" as const] };
  const record = foldOf({ ...evidence(stated), siblingRoute: siblingFromOpenRouter([routerRow()], MODEL, HOSTED), catalogRead: false });
  const generation = generationOf(valuesOf(record));
  expect(generation.context.window).toBe(32_000);
  expect(generation.input).toEqual(["text"]);
  expect(winnerAt(record, ["context", "window"])).toMatchObject({ source: tier });
  // The control: the router's window was attempted and lost.
  expect(attemptsAt(record, ["context", "window"])).toContainEqual(expect.objectContaining({ source: "sibling-route", value: WINDOW, won: false }));
});

test.each(TIERS)("no stated $tier value ever loses to the router's statement", ({ tier, evidence }) => {
  let differed = 0;
  fc.assert(
    fc.property(generationCapabilities, generationCapabilities, (stated, router) => {
      const sibling = { patch: { context: { window: router.context.window }, input: router.input }, guesses: [] };
      const record = foldOf({ ...evidence(stated), siblingRoute: sibling, catalogRead: false });
      const generation = generationOf(valuesOf(record));
      differed += stated.context.window === router.context.window ? 0 : 1;
      expect(winnerAt(record, ["context", "window"])?.source).toBe(tier);
      expect(generation.context.window).toBe(stated.context.window);
      expect(generation.input).toEqual(stated.input);
    }),
  );
  // The sample reached the side where the two statements disagree, so the winner was a real contest.
  expect(differed).toBeGreaterThan(0);
});

test("an embedding fold never reads the sibling tier, whatever the evidence carries", () => {
  const sibling = siblingFromOpenRouter([routerRow()], MODEL, HOSTED);
  const carried = synthesizeCapability("embedding", { siblingRoute: sibling, catalogRead: false }).record;
  expect(valuesOf(carried)).toStrictEqual({ kind: "embedding", embedding: EMBEDDING_FLOOR });
  if (carried.kind !== "embedding") {
    throw new Error(`an embedding fold wrote a ${carried.kind} record`);
  }
  expect(attemptsAt(carried, ["maxInputTokens"]).map((attempt) => attempt.source)).toEqual(["kind-floor"]);
  // The control: the same evidence on a generation fold is read.
  expect(winnerAt(foldOf({ siblingRoute: sibling, catalogRead: false }), ["context", "window"])?.source).toBe("sibling-route");
});
