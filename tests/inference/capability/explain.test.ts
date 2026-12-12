// @subject packages/inference/src/capability/explain.ts
// The explainer reads every fact of a record, for every kind: each leaf the block's schema names, with its value and
// every attempt that touched it, each attempt naming its source, the role that source plays and the evidence row's cite.
// The wire carries every leaf through the generated `factsSchema`, and only the record's own winner is marked won.
import type { CapabilityFacts, CapabilityOverride, LeafAttempt } from "@orb/contracts/inference";
import { capabilityOverrideSchema, GENERATION_INPUT_MODALITIES, LOCAL_LIGHT_EMBED_DTYPE_DEFAULT, RERANK_MIN_WINDOW_TOKENS } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { guessedGenerationCapabilities } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import { explainOf } from "#inference/capability/explain.ts";
import { clampToServedWindow, clampToTrainedWindow } from "#inference/capability/floor.ts";
import type { CapabilityRecord, RecordLeaf, Restatement } from "#inference/capability/record.ts";
import { derive, leavesOf, restate, valuesOf } from "#inference/capability/record.ts";
import { SIBLING_ROUTE_CITE } from "#inference/capability/sources/sibling-route/openrouter.ts";
import { synthesizeCapability } from "#inference/capability/synthesize.ts";
import type { Path } from "./record.fixtures.ts";
import { coverageGaps, pathText, restatedRecord } from "./record.fixtures.ts";

const CURATED_WINDOW = 400_000;
const CURATED_CAP = 128_000;
const MEASURED_WINDOW = 200_000;
const CURATED_DIMS = 1024;
const SERVED_DTYPE = LOCAL_LIGHT_EMBED_DTYPE_DEFAULT;
/** A pair window below the room a pair's special tokens need. */
const LISTED_RERANK_WINDOW = 8;
const CURATED_CITE = { dated: "2026-09-19", cite: "the vendor's model card: 400k window, 128k output" };
const MEASURED_CITE = { dated: "2026-11-02", cite: "our probe of the route: 200k accepted, 200k+1 refused" };
const EMBED_CITE = { dated: "2026-09-20", cite: "the embedder's config.json: hidden_size 1024" };
const WINDOW = { keys: ["context", "window"] } as const;

/** A leaf as every block's wire carries it, read without its block's value types. */
interface WireLeaf {
  readonly keys: readonly string[];
  readonly member?: string;
  readonly outcome: string;
  readonly value?: unknown;
  readonly attempts: readonly LeafAttempt<unknown>[];
}

function citedRow(row: Omit<CapabilityOverride, "evidence">, evidence: { readonly dated: string; readonly cite: string }): CapabilityOverride {
  return capabilityOverrideSchema.parse({ ...row, evidence });
}

function pathOf(leaf: { readonly keys: readonly string[]; readonly member?: string | undefined }): Path {
  return leaf.member === undefined ? leaf.keys : [...leaf.keys, leaf.member];
}

function wireLeaves(facts: CapabilityFacts): readonly WireLeaf[] {
  return facts.leaves;
}

function leafAt(facts: CapabilityFacts, path: Path): WireLeaf {
  const found = wireLeaves(facts).find((leaf) => pathText(pathOf(leaf)) === pathText(path));
  if (found === undefined) {
    throw new Error(`the explanation holds no leaf at ${pathText(path)}`);
  }
  return found;
}

/** The leaves an explanation misses or invents against its block's schema. */
function gapsOf(facts: CapabilityFacts): ReturnType<typeof coverageGaps> {
  return coverageGaps(facts.kind, wireLeaves(facts).map(pathOf));
}

const NO_GAPS = { unexplained: [], unnamed: [] };

function generationRecord(record: CapabilityRecord): Extract<CapabilityRecord, { readonly kind: "generation" }> {
  if (record.kind !== "generation") {
    throw new Error(`a generation fold wrote a ${record.kind} record`);
  }
  return record;
}

/** A record's leaves, read for where they sit and which attempt won. */
type OwnLeaf = RecordLeaf<"generation"> | RecordLeaf<"embedding"> | RecordLeaf<"rerank">;

function recordLeaves(record: CapabilityRecord): readonly OwnLeaf[] {
  switch (record.kind) {
    case "generation":
      return leavesOf(record);
    case "embedding":
      return leavesOf(record);
    case "rerank":
      return leavesOf(record);
  }
}

test.each(["generation", "embedding", "rerank"] as const)("the %s explanation holds exactly one leaf per schema leaf", (kind) => {
  const explanation = explainOf(synthesizeCapability(kind, { catalogRead: true }).record);
  expect(explanation.kind).toBe(kind);
  expect(gapsOf(explanation)).toEqual(NO_GAPS);
  // The control: an explanation missing one leaf, or holding one the schema does not name, is a gap.
  const [first, ...rest] = wireLeaves(explanation).map(pathOf);
  expect(coverageGaps(kind, rest).unexplained.length).toBeGreaterThan(0);
  expect(coverageGaps(kind, [...(first === undefined ? [] : [first]), ...rest, ["notALeaf"]]).unnamed).toEqual(["notALeaf"]);
});

test("a generated capability explains every leaf, each leaf standing at the value the capability states", () => {
  let reachedAbsent = false;
  let reachedMember = false;
  fc.assert(
    fc.property(guessedGenerationCapabilities, ({ generation, estimated }) => {
      const explanation = explainOf(restatedRecord({ kind: "generation", generation }, "curated", { estimated }));
      expect(gapsOf(explanation)).toEqual(NO_GAPS);
      expect(leafAt(explanation, ["context", "window"]).value).toBe(generation.context.window);
      expect(leafAt(explanation, ["output", "maxTokens"]).value).toEqual(generation.output.maxTokens);
      expect(leafAt(explanation, ["sampling"]).value).toEqual(generation.sampling);
      for (const member of GENERATION_INPUT_MODALITIES) {
        const stated = generation.input.includes(member);
        reachedMember ||= stated;
        reachedAbsent ||= !stated;
        expect(leafAt(explanation, ["input", member]).outcome, member).toBe(stated ? "stated" : "absent");
      }
    }),
  );
  // The sample reached both a stated member and an absent one.
  expect([reachedMember, reachedAbsent]).toEqual([true, true]);
});

test("a generation leaf names its winner's source, role and cite, a derived leaf its stage, and a catalog miss its attempt", () => {
  const curated = citedRow(
    { generation: { context: { window: CURATED_WINDOW }, output: { maxTokens: { min: 1, max: CURATED_CAP } } }, derive: ["input-limit"] },
    CURATED_CITE,
  );
  const measured = citedRow({ generation: { context: { window: MEASURED_WINDOW } } }, MEASURED_CITE);
  const { record } = synthesizeCapability("generation", { curated: [curated], measured: [measured], catalogRead: true });
  const explanation = explainOf(record);

  const window = leafAt(explanation, ["context", "window"]);
  expect(window).toMatchObject({ outcome: "stated", value: MEASURED_WINDOW });
  expect(window.attempts.map(({ source, role, outcome, won }) => ({ source, role, outcome, won }))).toEqual([
    { source: "kind-floor", role: "tier", outcome: "estimated", won: false },
    { source: "curated", role: "tier", outcome: "stated", won: false },
    { source: "advertised", role: "tier", outcome: "catalog-miss", won: false },
    { source: "measured", role: "tier", outcome: "stated", won: true },
  ]);
  expect(window.attempts.map((attempt) => attempt.cite)).toEqual([undefined, CURATED_CITE, undefined, MEASURED_CITE]);
  // An attempt from no evidence row carries no cite at all, not an empty one.
  expect(window.attempts.map((attempt) => Object.hasOwn(attempt, "cite"))).toEqual([false, true, false, true]);

  // A closed set's member says whether it is in the set; its position in a statement is no value a reader can use.
  const text = leafAt(explanation, ["input", "text"]);
  expect(text).toMatchObject({ member: "text", outcome: "stated" });
  expect([Object.hasOwn(text, "value"), ...text.attempts.map((attempt) => Object.hasOwn(attempt, "value"))]).toEqual(
    Array.from({ length: text.attempts.length + 1 }, () => false),
  );

  // The input cap is the derivation's: window − output from the two stated halves, with no cite of its own.
  const input = leafAt(explanation, ["context", "maxInputTokens"]);
  expect(input).toMatchObject({ outcome: "stated", value: MEASURED_WINDOW - CURATED_CAP });
  expect(input.attempts.at(-1)).toEqual({
    source: "input-limit",
    role: "derivation",
    step: expect.any(Number),
    outcome: "stated",
    value: MEASURED_WINDOW - CURATED_CAP,
    won: true,
  });

  // A leaf no source stated stands on the floor's guess.
  expect(leafAt(explanation, ["reasoning", "mode"]).attempts.find((attempt) => attempt.won)).toMatchObject({
    source: "kind-floor",
    outcome: "estimated",
  });
});

test("an embedding leaf names the cited row that stated it, and a served dtype names its stage", () => {
  const curated = citedRow({ kind: "embedding", embedding: { dims: CURATED_DIMS, input: ["text"], output: ["vector"] } }, EMBED_CITE);
  const { record } = synthesizeCapability("embedding", { curated: [curated], catalogRead: false });
  const folded = valuesOf(record);
  if (folded.kind !== "embedding") {
    throw new Error("an embedding fold projected to another kind");
  }
  const served = restate(record, "served-dtype", { capability: { kind: "embedding", embedding: { ...folded.embedding, dtype: SERVED_DTYPE } } });
  const explanation = explainOf(served);
  expect(leafAt(explanation, ["dims"]).attempts.find((attempt) => attempt.won)).toMatchObject({
    source: "curated",
    value: CURATED_DIMS,
    cite: EMBED_CITE,
  });
  const dtype = leafAt(explanation, ["dtype"]);
  expect(dtype).toMatchObject({ outcome: "stated", value: SERVED_DTYPE });
  expect(dtype.attempts.find((attempt) => attempt.won)).toMatchObject({ source: "served-dtype", role: "stage", value: SERVED_DTYPE });
  // The control: before the stage the dtype is the floor's absence.
  expect(leafAt(explainOf(record), ["dtype"]).outcome).toBe("absent");
});

test("a rerank leaf raised to the pair minimum names the derivation above the list that stated it", () => {
  const { record } = synthesizeCapability("rerank", {
    advertised: { kind: "rerank", patch: { maxInputTokens: LISTED_RERANK_WINDOW }, guesses: [] },
    catalogRead: true,
  });
  const window = leafAt(explainOf(record), ["maxInputTokens"]);
  expect(window.attempts.map(({ source, role, won }) => ({ source, role, won }))).toEqual([
    { source: "kind-floor", role: "tier", won: false },
    { source: "advertised", role: "tier", won: false },
    { source: "rerank-min-window", role: "derivation", won: true },
  ]);
  expect(window.value).toBe(RERANK_MIN_WINDOW_TOKENS);
});

test("every leaf marks won exactly the attempt the record's own winner is, and a derivation that wins is that winner", () => {
  const curated = citedRow({ generation: { output: { maxTokens: { min: 1, max: CURATED_CAP } } } }, CURATED_CITE);
  const record = generationRecord(synthesizeCapability("generation", { curated: [curated], catalogRead: true }).record);
  const derived = derive(record, "input-limit", ["output", "maxTokens"], { value: { min: 1, max: 4096 }, outcome: "stated" });
  const expectOwnWinners = (folded: CapabilityRecord): void => {
    const wire = wireLeaves(explainOf(folded));
    const own = recordLeaves(folded);
    expect(wire.map(pathOf).map(pathText)).toEqual(own.map(pathOf).map(pathText));
    own.forEach((leaf, at) => {
      const winner = leaf.fact.attempts.findIndex((attempt) => attempt.won);
      const shown = wire[at]?.attempts.map((attempt) => attempt.won) ?? [];
      expect(shown, pathText(pathOf(leaf))).toEqual(leaf.fact.attempts.map((_, index) => index === winner));
    });
  };
  expectOwnWinners(record);
  expectOwnWinners(derived);
  fc.assert(
    fc.property(guessedGenerationCapabilities, ({ generation, estimated }) => {
      expectOwnWinners(restatedRecord({ kind: "generation", generation }, "curated", { estimated }));
    }),
  );
  // The control: the derivation's attempt is the one the wire marks won once it wins.
  expect(leafAt(explainOf(derived), ["output", "maxTokens"]).attempts.map(({ source, won }) => ({ source, won }))).toEqual([
    { source: "kind-floor", won: false },
    { source: "curated", won: false },
    { source: "advertised", won: false },
    { source: "input-limit", won: true },
  ]);
});

test("a stage that a later stage undid stays on the leaf, and the later stage wins", () => {
  const curated = citedRow({ generation: { context: { window: CURATED_WINDOW } } }, CURATED_CITE);
  const record = generationRecord(synthesizeCapability("generation", { curated: [curated], catalogRead: false }).record);
  const folded = valuesOf(record);
  const guessed = restate(record, "served-window", { capability: folded, guesses: { estimated: [WINDOW] } });
  const restated = restate(guessed, "trained-window", { capability: folded, guesses: { stated: [WINDOW] } });
  expect(leafAt(explainOf(restated), ["context", "window"]).attempts.map(({ source, outcome, won }) => ({ source, outcome, won }))).toEqual([
    { source: "kind-floor", outcome: "estimated", won: false },
    { source: "curated", outcome: "stated", won: false },
    { source: "served-window", outcome: "estimated", won: false },
    { source: "trained-window", outcome: "stated", won: true },
  ]);
});

test("a stage that only turns the window into a guess wins the leaf at the same value", () => {
  const curated = citedRow({ generation: { context: { window: CURATED_WINDOW } } }, CURATED_CITE);
  const record = generationRecord(synthesizeCapability("generation", { curated: [curated], catalogRead: false }).record);
  const guessed = restate(record, "served-window", { capability: valuesOf(record), guesses: { estimated: [WINDOW] } });
  const window = leafAt(explainOf(guessed), ["context", "window"]);
  expect(window).toMatchObject({ outcome: "stated", value: CURATED_WINDOW });
  expect(window.attempts.map(({ source, outcome, value, won }) => ({ source, outcome, value, won }))).toEqual([
    { source: "kind-floor", outcome: "estimated", value: expect.any(Number), won: false },
    { source: "curated", outcome: "stated", value: CURATED_WINDOW, won: false },
    { source: "served-window", outcome: "estimated", value: CURATED_WINDOW, won: true },
  ]);
  // The control: a stage that restates the same value without a guess leaves the leaf alone.
  const unchanged = restate(record, "served-window", { capability: valuesOf(record) });
  expect(leafAt(explainOf(unchanged), ["context", "window"]).attempts.map(({ source }) => source)).toEqual(["kind-floor", "curated"]);
});

test("a clamp to a guessed window names the input cap it lowered as a guess, and a clamp to a stated window states it", () => {
  const curated = citedRow({ generation: { context: { window: CURATED_WINDOW, maxInputTokens: CURATED_WINDOW } } }, CURATED_CITE);
  const record = generationRecord(synthesizeCapability("generation", { curated: [curated], catalogRead: false }).record);
  const folded = valuesOf(record);
  const inputCap = (restatement: Restatement, source: "served-window" | "trained-window"): WireLeaf =>
    leafAt(explainOf(restate(record, source, restatement)), ["context", "maxInputTokens"]);
  const servedGuess = inputCap(clampToServedWindow(folded, { window: MEASURED_WINDOW, estimated: true }), "served-window");
  expect(servedGuess.attempts.find((attempt) => attempt.won)).toMatchObject({ source: "served-window", outcome: "estimated", value: MEASURED_WINDOW });
  const trainedGuess = inputCap(clampToTrainedWindow(folded, MEASURED_WINDOW, true), "trained-window");
  expect(trainedGuess.attempts.find((attempt) => attempt.won)).toMatchObject({ source: "trained-window", outcome: "estimated", value: MEASURED_WINDOW });
  // The control: a stated window the server serves lowers the input cap as a fact.
  const servedFact = inputCap(clampToServedWindow(folded, { window: MEASURED_WINDOW, estimated: false }), "served-window");
  expect(servedFact.attempts.find((attempt) => attempt.won)).toMatchObject({ source: "served-window", outcome: "stated", value: MEASURED_WINDOW });
});

test("a trained maximum is stated by the trained-window stage, and a fold without it states none", () => {
  const curated = citedRow({ generation: { context: { window: CURATED_WINDOW } } }, CURATED_CITE);
  const record = generationRecord(synthesizeCapability("generation", { curated: [curated], catalogRead: false }).record);
  const folded = valuesOf(record);
  if (folded.kind !== "generation") {
    throw new Error("a generation fold projected to another kind");
  }
  const trained = restate(record, "trained-window", {
    capability: { kind: "generation", generation: { ...folded.generation, context: { ...folded.generation.context, trained: MEASURED_WINDOW } } },
  });
  const leaf = leafAt(explainOf(trained), ["context", "trained"]);
  expect(leaf).toMatchObject({ outcome: "stated", value: MEASURED_WINDOW });
  expect(leaf.attempts.find((attempt) => attempt.won)).toMatchObject({ source: "trained-window", role: "stage" });
  // The control: without the stage's statement the context carries no trained maximum.
  expect(leafAt(explainOf(record), ["context", "trained"]).outcome).toBe("absent");
});

test("a sibling-route window names the router's models API as its winner", () => {
  const record = synthesizeCapability("generation", {
    siblingRoute: { patch: { context: { window: MEASURED_WINDOW } }, exact: true },
    catalogRead: false,
  }).record;
  const window = leafAt(explainOf(record), ["context", "window"]);
  expect(window).toMatchObject({ outcome: "stated", value: MEASURED_WINDOW });
  expect(window.attempts.map(({ source, role, outcome, won }) => ({ source, role, outcome, won }))).toEqual([
    { source: "kind-floor", role: "tier", outcome: "estimated", won: false },
    { source: "sibling-route", role: "tier", outcome: "stated", won: true },
  ]);
  expect(window.attempts.find((attempt) => attempt.won)?.cite).toEqual(SIBLING_ROUTE_CITE);
});
