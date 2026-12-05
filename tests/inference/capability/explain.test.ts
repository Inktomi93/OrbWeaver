// @subject packages/inference/src/capability/explain.ts
// The explainer reads every fact of a record, for every kind: each leaf the block's schema names, with its value and
// every attempt that touched it, each attempt naming its source, the role that source plays and the evidence row's cite,
// and the explanation naming the route it was folded for. The wire's seven generation facts are a projection of it, and
// only the record's own winning step is marked won there.
import type { CapabilityBlockName, CapabilityOverride, ExplainedFact } from "@orb/contracts/inference";
import { CAPABILITY_FACTS, capabilityOverrideSchema, GENERATION_INPUT_MODALITIES, providerIdSchema, RERANK_MIN_WINDOW_TOKENS } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { markedGenerationCapabilities } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import type { ExplainedLeaf, RecordExplanation } from "#inference/capability/explain.ts";
import { explainFacts, explainOf } from "#inference/capability/explain.ts";
import type { CapabilityRecord } from "#inference/capability/record.ts";
import { derive, restate, valuesOf } from "#inference/capability/record.ts";
import { SIBLING_ROUTE_CITE } from "#inference/capability/sources/sibling-route/openrouter.ts";
import { synthesizeCapability } from "#inference/capability/synthesize.ts";
import type { RouteKey } from "#inference/contract/identity.ts";
import type { Path } from "./record.fixtures.ts";
import { coverageGaps, pathText, restatedRecord } from "./record.fixtures.ts";

const ROUTE: RouteKey = {
  provider: providerIdSchema.parse("openrouter"),
  wire: "openai-compat",
  api: "chat-completions",
  nativeChat: null,
  samplerEnvelope: null,
};
const CURATED_WINDOW = 400_000;
const CURATED_CAP = 128_000;
const MEASURED_WINDOW = 200_000;
const CURATED_DIMS = 1024;
const SERVED_DTYPE = "q8";
/** A pair window below the room a pair's special tokens need. */
const LISTED_RERANK_WINDOW = 8;
const CURATED_CITE = { dated: "2026-09-19", cite: "the vendor's model card: 400k window, 128k output" };
const MEASURED_CITE = { dated: "2026-11-02", cite: "our probe of the route: 200k accepted, 200k+1 refused" };
const EMBED_CITE = { dated: "2026-09-20", cite: "the embedder's config.json: hidden_size 1024" };

function citedRow(
  row: Omit<CapabilityOverride, "evidence">,
  evidence: { readonly dated: string; readonly cite: string },
  tier: "curated" | "measured",
): CapabilityOverride {
  return capabilityOverrideSchema.parse({ ...row, evidence: { tier, ...evidence } });
}

function pathOf(leaf: { readonly keys: readonly string[]; readonly member?: string }): Path {
  return leaf.member === undefined ? leaf.keys : [...leaf.keys, leaf.member];
}

function leafAt<Name extends CapabilityBlockName>(leaves: readonly ExplainedLeaf<Name>[], path: Path): ExplainedLeaf<Name> {
  const found = leaves.find((leaf) => pathText(pathOf(leaf)) === pathText(path));
  if (found === undefined) {
    throw new Error(`the explanation holds no leaf at ${pathText(path)}`);
  }
  return found;
}

/** The leaves an explanation misses or invents against its block's schema. */
function gapsOf(explanation: RecordExplanation): ReturnType<typeof coverageGaps> {
  return coverageGaps(explanation.kind, explanation.leaves.map(pathOf));
}

const NO_GAPS = { unexplained: [], unnamed: [] };

function generationRecord(record: CapabilityRecord): Extract<CapabilityRecord, { readonly kind: "generation" }> {
  if (record.kind !== "generation") {
    throw new Error(`a generation fold wrote a ${record.kind} record`);
  }
  return record;
}

test.each(["generation", "embedding", "rerank"] as const)("the %s explanation holds exactly one leaf per schema leaf, and no mark", (kind) => {
  const explanation = explainOf(synthesizeCapability(kind, { catalogRead: true }).record, ROUTE);
  expect(explanation.kind).toBe(kind);
  expect(explanation.route).toEqual(ROUTE);
  expect(gapsOf(explanation)).toEqual(NO_GAPS);
  // The control: an explanation missing one leaf, or holding one the schema does not name, is a gap.
  const [first, ...rest] = explanation.leaves.map(pathOf);
  expect(coverageGaps(kind, rest).unexplained.length).toBeGreaterThan(0);
  expect(coverageGaps(kind, [...(first === undefined ? [] : [first]), ...rest, ["notALeaf"]]).unnamed).toEqual(["notALeaf"]);
});

test("a generated capability explains every leaf, each leaf standing at the value the capability states", () => {
  let reachedAbsent = false;
  let reachedMember = false;
  fc.assert(
    fc.property(markedGenerationCapabilities, (generation) => {
      const explanation = explainOf(restatedRecord({ kind: "generation", generation }, "curated"), ROUTE);
      if (explanation.kind !== "generation") {
        throw new Error("a generation capability explained as another kind");
      }
      expect(gapsOf(explanation)).toEqual(NO_GAPS);
      expect(leafAt(explanation.leaves, ["context", "window"]).value).toBe(generation.context.window);
      expect(leafAt(explanation.leaves, ["output", "maxTokens"]).value).toEqual(generation.output.maxTokens);
      expect(leafAt(explanation.leaves, ["sampling"]).value).toEqual(generation.sampling);
      for (const member of GENERATION_INPUT_MODALITIES) {
        const stated = generation.input.includes(member);
        reachedMember ||= stated;
        reachedAbsent ||= !stated;
        expect(leafAt(explanation.leaves, ["input", member]).outcome, member).toBe(stated ? "stated" : "absent");
      }
    }),
  );
  // The sample reached both a stated member and an absent one.
  expect([reachedMember, reachedAbsent]).toEqual([true, true]);
});

test("a generation leaf names its winner's source, role and cite, a derived leaf its stage, and a catalog miss its attempt", () => {
  const curated = citedRow(
    { generation: { context: { window: CURATED_WINDOW, inputDerived: true }, output: { maxTokens: { min: 1, max: CURATED_CAP } } } },
    CURATED_CITE,
    "curated",
  );
  const measured = citedRow({ generation: { context: { window: MEASURED_WINDOW } } }, MEASURED_CITE, "measured");
  const { record } = synthesizeCapability("generation", { curated: [curated], measured: [measured], catalogRead: true });
  const explanation = explainOf(record, ROUTE);
  if (explanation.kind !== "generation") {
    throw new Error("a generation record explained as another kind");
  }

  const window = leafAt(explanation.leaves, ["context", "window"]);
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
  const text = leafAt(explanation.leaves, ["input", "text"]);
  expect(text).toMatchObject({ member: "text", outcome: "stated" });
  expect([Object.hasOwn(text, "value"), ...text.attempts.map((attempt) => Object.hasOwn(attempt, "value"))]).toEqual(
    Array.from({ length: text.attempts.length + 1 }, () => false),
  );

  // The input cap is the derivation's: window − output from the two stated halves, with no cite of its own.
  const input = leafAt(explanation.leaves, ["context", "maxInputTokens"]);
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
  expect(leafAt(explanation.leaves, ["reasoning", "mode"]).attempts.find((attempt) => attempt.won)).toMatchObject({
    source: "kind-floor",
    outcome: "estimated",
  });
});

test("an embedding leaf names the cited row that stated it, and a served dtype names its stage", () => {
  const curated = citedRow({ kind: "embedding", embedding: { dims: CURATED_DIMS, input: ["text"], output: ["vector"] } }, EMBED_CITE, "curated");
  const { record } = synthesizeCapability("embedding", { curated: [curated], catalogRead: false });
  const folded = valuesOf(record);
  if (folded.kind !== "embedding") {
    throw new Error("an embedding fold projected to another kind");
  }
  const served = restate(record, "served-dtype", { kind: "embedding", embedding: { ...folded.embedding, dtype: SERVED_DTYPE } });
  const explanation = explainOf(served, ROUTE);
  if (explanation.kind !== "embedding") {
    throw new Error("an embedding record explained as another kind");
  }
  expect(leafAt(explanation.leaves, ["dims"]).attempts.find((attempt) => attempt.won)).toMatchObject({
    source: "curated",
    value: CURATED_DIMS,
    cite: EMBED_CITE,
  });
  const dtype = leafAt(explanation.leaves, ["dtype"]);
  expect(dtype).toMatchObject({ outcome: "stated", value: SERVED_DTYPE });
  expect(dtype.attempts.find((attempt) => attempt.won)).toMatchObject({ source: "served-dtype", role: "stage", value: SERVED_DTYPE });
  // The control: before the stage the dtype is the floor's absence.
  const unserved = explainOf(record, ROUTE);
  expect(unserved.kind === "embedding" ? leafAt(unserved.leaves, ["dtype"]).outcome : undefined).toBe("absent");
});

test("a rerank leaf raised to the pair minimum names the derivation above the list that stated it", () => {
  const { record } = synthesizeCapability("rerank", { advertised: { maxInputTokens: LISTED_RERANK_WINDOW }, catalogRead: true });
  const explanation = explainOf(record, ROUTE);
  if (explanation.kind !== "rerank") {
    throw new Error("a rerank record explained as another kind");
  }
  const window = leafAt(explanation.leaves, ["maxInputTokens"]);
  expect(window.attempts.map(({ source, role, won }) => ({ source, role, won }))).toEqual([
    { source: "kind-floor", role: "tier", won: false },
    { source: "advertised", role: "tier", won: false },
    { source: "rerank-min-window", role: "derivation", won: true },
  ]);
  expect(window.value).toBe(RERANK_MIN_WINDOW_TOKENS);
});

test("the wire marks no attempt won when the record's winner has no wire source, never the last one shown", () => {
  const curated = citedRow({ generation: { output: { maxTokens: { min: 1, max: CURATED_CAP } } } }, CURATED_CITE, "curated");
  const record = generationRecord(synthesizeCapability("generation", { curated: [curated], catalogRead: false }).record);
  const maxOutputOf = (folded: CapabilityRecord): ExplainedFact | undefined =>
    explainFacts(folded, explainOf(folded, ROUTE)).find((fact) => fact.fact === "maxOutput");

  // The control: the cited row's attempt is the record's winner, and the wire marks it won.
  expect(maxOutputOf(record)?.attempts.map(({ source, won }) => ({ source, won }))).toEqual([
    { source: "kind-floor", won: false },
    { source: "curated", won: true },
  ]);

  const derived = derive(record, "input-limit", ["output", "maxTokens"], { value: { min: 1, max: 4096 }, outcome: "stated" });
  const wire = maxOutputOf(derived);
  expect(wire?.value).toMatchObject({ max: 4096 });
  expect(wire?.attempts.map(({ source, won }) => ({ source, won }))).toEqual([
    { source: "kind-floor", won: false },
    { source: "curated", won: false },
  ]);
});

test("a wire fact holds only the steps under its own keys, and names a catalog miss", () => {
  const curated = citedRow({ generation: { output: { maxTokens: { min: 1, max: CURATED_CAP } } } }, CURATED_CITE, "curated");
  const measured = citedRow({ generation: { sampling: { temperature: { min: 0, max: 2 } } } }, MEASURED_CITE, "measured");
  const record = synthesizeCapability("generation", { curated: [curated], measured: [measured], catalogRead: true }).record;
  const facts = explainFacts(record, explainOf(record, ROUTE));
  expect(facts.find((fact) => fact.fact === "maxOutput")?.attempts).toEqual([
    { source: "kind-floor", outcome: "stated", value: expect.any(Number), won: false },
    { source: "curated", outcome: "stated", value: CURATED_CAP, won: true },
    { source: "advertised", outcome: "catalog-miss", value: null, won: false },
  ]);
  // The control: the measured row's step is on the fact it stated.
  expect(facts.find((fact) => fact.fact === "samplers")?.attempts.map(({ source, won }) => ({ source, won }))).toEqual([
    { source: "kind-floor", won: false },
    { source: "advertised", won: false },
    { source: "measured", won: true },
  ]);
});

test("a wire fact over several leaves lists its steps in order and marks the latest winning one, whichever leaf it touched", () => {
  // The later step touches the leaf the schema names first, so the steps arrive out of order across the leaves.
  const curated = citedRow({ generation: { reasoning: { enabled: true } } }, CURATED_CITE, "curated");
  const measured = citedRow({ generation: { reasoning: { mode: "effort" } } }, MEASURED_CITE, "measured");
  const record = synthesizeCapability("generation", { curated: [curated], measured: [measured], catalogRead: false }).record;
  const reasoning = explainFacts(record, explainOf(record, ROUTE)).find((fact) => fact.fact === "reasoning");
  expect(reasoning?.attempts.map(({ source, won }) => ({ source, won }))).toEqual([
    { source: "kind-floor", won: false },
    { source: "curated", won: false },
    { source: "measured", won: true },
  ]);
});

test("a stage that a later stage undid leaves the wire, and the later stage wins", () => {
  const curated = citedRow({ generation: { context: { window: CURATED_WINDOW } } }, CURATED_CITE, "curated");
  const record = generationRecord(synthesizeCapability("generation", { curated: [curated], catalogRead: false }).record);
  const folded = valuesOf(record);
  if (folded.kind !== "generation") {
    throw new Error("a generation fold projected to another kind");
  }
  const guessed = restate(record, "served-window", {
    kind: "generation",
    generation: { ...folded.generation, context: { ...folded.generation.context, windowEstimated: true } },
  });
  const restated = restate(guessed, "trained-window", folded);
  const window = explainFacts(restated, explainOf(restated, ROUTE)).find((fact) => fact.fact === "window");
  expect(window?.attempts.map(({ source, won }) => ({ source, won }))).toEqual([
    { source: "kind-floor", won: false },
    { source: "curated", won: false },
    { source: "trained-window", won: true },
  ]);
});

test("a stage that only re-marked a value a later stage replaced leaves the wire", () => {
  const curated = citedRow({ generation: { context: { window: CURATED_WINDOW } } }, CURATED_CITE, "curated");
  const record = generationRecord(synthesizeCapability("generation", { curated: [curated], catalogRead: false }).record);
  const folded = valuesOf(record);
  if (folded.kind !== "generation") {
    throw new Error("a generation fold projected to another kind");
  }
  const guessed = restate(record, "served-window", {
    kind: "generation",
    generation: { ...folded.generation, context: { ...folded.generation.context, windowEstimated: true } },
  });
  const clamped = restate(guessed, "trained-window", {
    kind: "generation",
    generation: { ...folded.generation, context: { ...folded.generation.context, window: MEASURED_WINDOW } },
  });
  const window = explainFacts(clamped, explainOf(clamped, ROUTE)).find((fact) => fact.fact === "window");
  expect(window?.attempts.map(({ source, value, won }) => ({ source, value, won }))).toEqual([
    { source: "kind-floor", value: expect.any(Number), won: false },
    { source: "curated", value: CURATED_WINDOW, won: false },
    { source: "trained-window", value: MEASURED_WINDOW, won: true },
  ]);
});

test("a window a preset may set carries the most it may be set to", () => {
  const curated = citedRow({ generation: { context: { window: CURATED_WINDOW } } }, CURATED_CITE, "curated");
  const record = generationRecord(synthesizeCapability("generation", { curated: [curated], catalogRead: false }).record);
  const folded = valuesOf(record);
  if (folded.kind !== "generation") {
    throw new Error("a generation fold projected to another kind");
  }
  const settable = restate(record, "route", {
    kind: "generation",
    generation: { ...folded.generation, context: { ...folded.generation.context, settable: { max: MEASURED_WINDOW }, sendsWindow: true } },
  });
  expect(explainFacts(settable, explainOf(settable, ROUTE)).find((fact) => fact.fact === "window")?.value).toEqual({
    window: CURATED_WINDOW,
    estimated: false,
    declared: false,
    settableMax: MEASURED_WINDOW,
    sendsWindow: true,
  });
  // The control: without the route's statement the window carries no maximum.
  expect(present(explainFacts(record, explainOf(record, ROUTE)).find((fact) => fact.fact === "window")).value).not.toHaveProperty("settableMax");
});

test("a sibling-route window names the router's models API, and the wire names the sibling route as its winner", () => {
  const record = synthesizeCapability("generation", { siblingRoute: { context: { window: MEASURED_WINDOW } }, catalogRead: false }).record;
  const explanation = explainOf(record, ROUTE);
  if (explanation.kind !== "generation") {
    throw new Error("a generation record explained as another kind");
  }
  expect(leafAt(explanation.leaves, ["context", "window"]).attempts.find((attempt) => attempt.won)).toMatchObject({
    source: "sibling-route",
    role: "tier",
    value: MEASURED_WINDOW,
    cite: SIBLING_ROUTE_CITE,
  });
  const window = present(explainFacts(record, explanation).find((fact) => fact.fact === "window"));
  expect(window.value).toMatchObject({ window: MEASURED_WINDOW });
  expect(window.attempts.map(({ source, won }) => ({ source, won }))).toEqual([
    { source: "kind-floor", won: false },
    { source: "sibling-route", won: true },
  ]);
});

test("a stage that only turns the window into a guess shows on the wire as the winner", () => {
  const curated = citedRow({ generation: { context: { window: CURATED_WINDOW } } }, CURATED_CITE, "curated");
  const record = generationRecord(synthesizeCapability("generation", { curated: [curated], catalogRead: false }).record);
  const folded = valuesOf(record);
  if (folded.kind !== "generation") {
    throw new Error("a generation fold projected to another kind");
  }
  const guessed = restate(record, "served-window", {
    kind: "generation",
    generation: { ...folded.generation, context: { ...folded.generation.context, windowEstimated: true } },
  });
  const window = explainFacts(guessed, explainOf(guessed, ROUTE)).find((fact) => fact.fact === "window");
  expect(window?.value).toMatchObject({ window: CURATED_WINDOW, estimated: true });
  expect(window?.attempts.map(({ source, value, won }) => ({ source, value, won }))).toEqual([
    { source: "kind-floor", value: expect.any(Number), won: false },
    { source: "curated", value: CURATED_WINDOW, won: false },
    { source: "served-window", value: CURATED_WINDOW, won: true },
  ]);
});

test("a non-generation record has no wire facts", () => {
  const record = synthesizeCapability("embedding", { catalogRead: false }).record;
  expect(explainFacts(record, explainOf(record, ROUTE))).toEqual([]);
  // The control: a generation record has every one.
  const generation = synthesizeCapability("generation", { catalogRead: false }).record;
  expect(explainFacts(generation, explainOf(generation, ROUTE)).map((fact) => fact.fact)).toEqual(CAPABILITY_FACTS);
});
