// @subject packages/inference/src/capability/record.ts
// @subject packages/inference/src/capability/synthesize.ts
// The fact record at runtime. The fold's record holds exactly the zod leaves of its block, at the depth
// `LEAF_GRANULARITY` declares; a generated capability survives the trip into the record and back, guesses included; each
// leaf names the source that won it, whether a tier stated it, a measurement did or a derivation computed it; and a stage
// adds an attempt only where it moved a value or named a leaf. The type half is `record.test-d.ts`.
import type { Capability, CapabilityBlockName, TurnsCapability } from "@orb/contracts/inference";
import { capabilityOverrideSchema, GENERATION_INPUT_MODALITIES, granularityOf } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/node";
import { guessedGenerationCapabilities } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import type { CapabilityRecord } from "#inference/capability/record.ts";
import { attemptsAt, leavesOf, restate, valuesOf, winnerAt } from "#inference/capability/record.ts";
import { synthesizeCapability } from "#inference/capability/synthesize.ts";
import type { Path } from "./record.fixtures.ts";
import { factLeaves, isPrefix, pathText, restatedRecord } from "./record.fixtures.ts";

const CURATED_WINDOW = 400_000;
const CURATED_CAP = 128_000;
const NEGATIVE_WINDOW = -5;
const WINDOW = { keys: ["context", "window"] } as const;

/** Every fact the record holds, by where it sits: a fact's own path, a member's path under its set. */
function recordFacts(node: unknown, prefix: Path = []): readonly { readonly path: Path; readonly member: boolean }[] {
  if (!isPlainObject(node)) {
    return [];
  }
  if ("attempts" in node) {
    return [{ path: prefix, member: false }];
  }
  const members = node["members"];
  if (isPlainObject(members)) {
    return Object.keys(members).map((member) => ({ path: [...prefix, member], member: true }));
  }
  const cells = "cells" in node ? node["cells"] : node;
  return isPlainObject(cells) ? Object.entries(cells).flatMap(([key, child]) => recordFacts(child, [...prefix, key])) : [];
}

function floorRecord(kind: CapabilityBlockName): CapabilityRecord {
  return synthesizeCapability(kind, { catalogRead: false }).record;
}

test.each(["generation", "embedding", "rerank"] as const)("the %s record holds exactly its zod leaves, at the declared depth", (kind) => {
  const record = floorRecord(kind);
  const facts = recordFacts(record.facts);
  const leaves = factLeaves(kind);
  // Every schema leaf sits under exactly one fact, and every fact names a schema node.
  for (const leaf of leaves) {
    expect(
      facts.filter((fact) => isPrefix(fact.path, leaf)).map((fact) => pathText(fact.path)),
      pathText(leaf),
    ).toHaveLength(1);
  }
  for (const fact of facts) {
    expect(
      leaves.some((leaf) => isPrefix(fact.path, leaf)),
      pathText(fact.path),
    ).toBe(true);
  }
  // The depth is the declaration's: a fact stops where its key is one fact, a member sits under a per-member set, and
  // every level above either is per cell.
  for (const fact of facts) {
    const owner = fact.member ? fact.path.slice(0, -1) : fact.path;
    expect(granularityOf(kind, owner), pathText(fact.path)).toMatch(fact.member ? /^perMember$/u : /^(atomic|fieldMerged)$/u);
    for (let depth = 1; depth < owner.length; depth += 1) {
      expect(granularityOf(kind, owner.slice(0, depth)), pathText(fact.path)).toBe("perCell");
    }
  }
});

test("the generation record's granularity classes sit where the declaration puts them", () => {
  const paths = recordFacts(floorRecord("generation").facts).map((fact) => pathText(fact.path));
  expect(paths).toEqual(
    expect.arrayContaining(["sampling", "tools", "turns > assistantPrefill", "turns > promptCacheKey", "input > image", "output > maxTokens"]),
  );
  expect(paths).not.toContain("sampling > temperature");
  expect(paths).not.toContain("tools > parallel");
  expect(paths).not.toContain("turns");
});

test("a generated capability, guesses included, survives the trip into the record and back, each guess its leaf's winner", () => {
  let guessesReached = 0;
  fc.assert(
    fc.property(guessedGenerationCapabilities, ({ generation, estimated }) => {
      const capability: Capability = { kind: "generation", generation };
      const record = restatedRecord(capability, "curated", { estimated });
      expect(valuesOf(record)).toEqual(capability);
      if (record.kind !== "generation") {
        throw new Error("a generation capability restated as another kind");
      }
      const leaves = leavesOf(record);
      for (const guess of estimated) {
        const leaf = leaves.find((candidate) => pathText(candidate.keys) === pathText(guess.keys) && candidate.member === guess.member);
        expect(leaf?.fact.attempts.find((attempt) => attempt.won)?.outcome, pathText(guess.keys)).toBe("estimated");
      }
      guessesReached += estimated.length;
    }),
  );
  // The sample named guesses at all.
  expect(guessesReached).toBeGreaterThan(0);
});

test("a stated, a measured and a derived leaf each name the source that won it", () => {
  const curated = capabilityOverrideSchema.parse({
    generation: { context: { window: CURATED_WINDOW }, output: { maxTokens: { min: 1, max: CURATED_CAP } } },
    derive: ["input-limit"],
  });
  const measured = capabilityOverrideSchema.parse({ generation: { sampling: { temperature: { min: 0, max: 2 } } } });
  const { record } = synthesizeCapability("generation", { curated: [curated], measured: [measured], catalogRead: false });
  if (record.kind !== "generation") {
    throw new Error("a generation fold wrote another kind");
  }
  expect(winnerAt(record, ["context", "window"])).toMatchObject({ source: "curated", outcome: "stated", value: CURATED_WINDOW });
  expect(winnerAt(record, ["sampling"])).toMatchObject({ source: "measured", outcome: "stated", value: { temperature: { min: 0, max: 2 } } });
  expect(winnerAt(record, ["context", "maxInputTokens"])).toMatchObject({ source: "input-limit", outcome: "stated", value: CURATED_WINDOW - CURATED_CAP });
  // A leaf nothing stated stays the kind floor's guess.
  expect(winnerAt(record, ["reasoning", "mode"])).toMatchObject({ source: "kind-floor", outcome: "estimated" });
  const projected = valuesOf(record);
  expect(projected.kind === "generation" ? projected.generation.context : undefined).toEqual({
    window: CURATED_WINDOW,
    maxInputTokens: CURATED_WINDOW - CURATED_CAP,
  });

  // The control: the same row without the derivation rule derives nothing.
  const unmarked = capabilityOverrideSchema.parse({ generation: { context: { window: CURATED_WINDOW }, output: { maxTokens: { min: 1, max: CURATED_CAP } } } });
  const plain = synthesizeCapability("generation", { curated: [unmarked], catalogRead: false }).record;
  expect(plain.kind === "generation" ? winnerAt(plain, ["context", "maxInputTokens"]) : undefined).toMatchObject({ source: "kind-floor", outcome: "absent" });
});

test("a guessed window derives no input cap, and a server's guess stays a guess on the same source", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { output: { maxTokens: { min: 1, max: CURATED_CAP } } }, derive: ["input-limit"] });
  const advertised = { kind: "generation" as const, patch: { context: { window: CURATED_WINDOW } }, guesses: [WINDOW] };
  const { record } = synthesizeCapability("generation", { curated: [curated], advertised, catalogRead: true });
  if (record.kind !== "generation") {
    throw new Error("a generation fold wrote another kind");
  }
  expect(winnerAt(record, ["context", "window"])).toMatchObject({ source: "advertised", outcome: "estimated", value: CURATED_WINDOW });
  expect(winnerAt(record, ["context", "maxInputTokens"])).toMatchObject({ source: "kind-floor", outcome: "absent" });
  const projected = valuesOf(record);
  expect(projected.kind === "generation" ? projected.generation.context : undefined).toEqual({ window: CURATED_WINDOW });
});

test("a stage adds an attempt only where it moved a value or named a leaf", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { context: { window: CURATED_WINDOW } } });
  const { record } = synthesizeCapability("generation", { curated: [curated], catalogRead: false });
  if (record.kind !== "generation") {
    throw new Error("a generation fold wrote another kind");
  }
  const before = attemptsAt(record, ["context", "window"]).length;
  const unchanged = restate(record, "route", { capability: valuesOf(record) });
  expect(unchanged.kind === "generation" ? attemptsAt(unchanged, ["context", "window"]).length : 0).toBe(before);

  // A served window a route runs below the stated one, the shape the served-window stage hands back.
  const folded = generationOf(valuesOf(record)).generation;
  const served = restate(record, "served-window", {
    capability: { kind: "generation", generation: { ...folded, context: { window: 4096 } } },
    guesses: { estimated: [WINDOW] },
  });
  expect(served.kind === "generation" ? winnerAt(served, ["context", "window"]) : undefined).toMatchObject({
    source: "served-window",
    outcome: "estimated",
    value: 4096,
  });
  expect(served.kind === "generation" ? attemptsAt(served, ["context", "window"]).length : 0).toBe(before + 1);
  const projected = valuesOf(served);
  expect(projected.kind === "generation" ? projected.generation.context : undefined).toEqual({ window: 4096 });
});

test("a stage that restates a value the leaf refuses is refused by the record's own freeze check, before any projection parses it", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { context: { window: CURATED_WINDOW } } });
  const { record } = synthesizeCapability("generation", { curated: [curated], catalogRead: false });
  const folded = generationOf(valuesOf(record)).generation;
  const restatedWindow = (window: number): CapabilityRecord =>
    restate(record, "served-window", { capability: { kind: "generation", generation: { ...folded, context: { window } } } });
  // Positive control: a window the leaf accepts freezes, so the refusal below is the value and not the restatement.
  const accepted = restatedWindow(4096);
  expect(accepted.kind === "generation" ? winnerAt(accepted, ["context", "window"]) : undefined).toMatchObject({ source: "served-window", value: 4096 });
  expect(() => restatedWindow(NEGATIVE_WINDOW)).toThrow(/holds a value the leaf refuses/u);
});

function generationOf(capability: Capability): Capability & { readonly kind: "generation" } {
  if (capability.kind !== "generation") {
    throw new Error("expected a generation capability");
  }
  return capability;
}

test("a stage that only turns a value into a guess adds an attempt that keeps the value", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { context: { window: CURATED_WINDOW } } });
  const { record } = synthesizeCapability("generation", { curated: [curated], catalogRead: false });
  const stated = generationOf(valuesOf(record));
  const guessed = restate(record, "served-window", { capability: stated, guesses: { estimated: [WINDOW] } });
  expect(guessed.kind === "generation" ? winnerAt(guessed, ["context", "window"]) : undefined).toMatchObject({
    source: "served-window",
    outcome: "estimated",
    value: CURATED_WINDOW,
  });
  expect(generationOf(valuesOf(guessed)).generation.context).toEqual({ window: CURATED_WINDOW });
  // A stage applied again to its own record, as a reread of a stored record does, names a guess the leaf already holds.
  const again = restate(guessed, "served-window", { capability: stated, guesses: { estimated: [WINDOW] } });
  expect(again.kind === "generation" ? attemptsAt(again, ["context", "window"]) : []).toHaveLength(
    guessed.kind === "generation" ? attemptsAt(guessed, ["context", "window"]).length : -1,
  );
});

test("a guess a stage names on one member of a set leaves the other members and every other leaf as they were", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { input: ["text", "image"], context: { window: CURATED_WINDOW } } });
  const { record } = synthesizeCapability("generation", { curated: [curated], catalogRead: false });
  const guessed = restate(record, "served-window", { capability: valuesOf(record), guesses: { estimated: [{ keys: ["input"], member: "image" }] } });
  if (guessed.kind !== "generation") {
    throw new Error("a generation record restated as another kind");
  }
  const memberWinner = (member: string): unknown =>
    leavesOf(guessed)
      .find((leaf) => pathText(leaf.keys) === "input" && leaf.member === member)
      ?.fact.attempts.find((attempt) => attempt.won);
  expect(memberWinner("image")).toMatchObject({ source: "served-window", outcome: "estimated" });
  expect(memberWinner("text")).toMatchObject({ source: "curated", outcome: "stated" });
  expect(winnerAt(guessed, ["context", "window"])).toMatchObject({ source: "curated", outcome: "stated", value: CURATED_WINDOW });
});

test("a stage that carries a guessed value through without naming it leaves the guess standing", () => {
  const advertised = { kind: "generation" as const, patch: { context: { window: CURATED_WINDOW } }, guesses: [WINDOW] };
  const { record } = synthesizeCapability("generation", { advertised, catalogRead: true });
  if (record.kind !== "generation") {
    throw new Error("a generation fold wrote another kind");
  }
  const carried = restate(record, "route", { capability: valuesOf(record) });
  if (carried.kind !== "generation") {
    throw new Error("a generation record restated as another kind");
  }
  expect(winnerAt(carried, ["context", "window"])).toMatchObject({ source: "advertised", outcome: "estimated", value: CURATED_WINDOW });
  expect(attemptsAt(carried, ["context", "window"])).toHaveLength(attemptsAt(record, ["context", "window"]).length);
});

test("a declared window wins as the declaration's statement, and a stored mark key states nothing", () => {
  const { record } = synthesizeCapability("generation", { declared: [{ generation: { context: { window: CURATED_WINDOW } } }], catalogRead: false });
  if (record.kind !== "generation") {
    throw new Error("a generation fold wrote another kind");
  }
  expect(winnerAt(record, ["context", "window"])).toMatchObject({ source: "declared", outcome: "stated", value: CURATED_WINDOW });
  // A row stored before the marks died may still hold one; the declared schema reads it as no key at all.
  const stored = capabilityOverrideSchema.parse({ generation: { context: { window: CURATED_WINDOW, windowEstimated: true } } });
  expect(stored.generation?.context).toEqual({ window: CURATED_WINDOW });
});

test("a model list with no row is a miss on every leaf it can state, and a miss never wins", () => {
  const { record } = synthesizeCapability("generation", { catalogRead: true });
  if (record.kind !== "generation") {
    throw new Error("a generation fold wrote another kind");
  }
  expect(attemptsAt(record, ["context", "window"]).map(({ source, outcome, won }) => ({ source, outcome, won }))).toEqual([
    { source: "kind-floor", outcome: "estimated", won: true },
    { source: "advertised", outcome: "catalog-miss", won: false },
  ]);
  // Every input member a chat turn can carry is its own leaf, audio and file included, and each is a miss.
  expect(attemptsAt(record, ["input"]).filter((attempt) => attempt.outcome === "catalog-miss")).toHaveLength(GENERATION_INPUT_MODALITIES.length);
  // A list states a local server's prefill and a router's implicit cache, and no other turn cell.
  const missedCells = (cell: keyof TurnsCapability): boolean => attemptsAt(record, ["turns", cell]).some((attempt) => attempt.outcome === "catalog-miss");
  expect(missedCells("assistantPrefill")).toBe(true);
  expect(missedCells("providerImplicitPromptCache")).toBe(true);
  // The control: no list states a mid-history system row, so its cell records no miss.
  expect(missedCells("midConversationSystem")).toBe(false);
});

test("attempts under a key come back in application order across their leaves", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { reasoning: { mode: "effort" } } });
  const measured = capabilityOverrideSchema.parse({ generation: { reasoning: { enabled: true } } });
  const { record } = synthesizeCapability("generation", { curated: [curated], measured: [measured], catalogRead: false });
  if (record.kind !== "generation") {
    throw new Error("a generation fold wrote another kind");
  }
  const steps = attemptsAt(record, ["reasoning"]).map((attempt) => attempt.step);
  expect(steps).toEqual(steps.toSorted((left, right) => left - right));
  expect(attemptsAt(record, ["reasoning"]).at(-1)).toMatchObject({ source: "measured", value: true, won: true });
});

test("embedding and rerank values survive the trip into the record and back", () => {
  const embedding: Capability = {
    kind: "embedding",
    embedding: {
      dims: 768,
      mrl: true,
      maxInputTokens: 8192,
      input: ["text"],
      output: ["vector"],
      instructionAware: true,
    },
  };
  const rerank: Capability = { kind: "rerank", rerank: { maxInputTokens: 2048, input: ["text"], instructionAware: false } };
  expect(valuesOf(restatedRecord(embedding, "advertised"))).toEqual(embedding);
  expect(valuesOf(restatedRecord(rerank, "advertised"))).toEqual(rerank);
});

test("a stage cannot turn one kind's record into another kind", () => {
  expect(() => restate(floorRecord("generation"), "route", { capability: valuesOf(floorRecord("rerank")) })).toThrow(
    /turned a generation capability into a rerank one/u,
  );
});

test("a patch value the leaf's own schema refuses never reaches the record", () => {
  expect(() =>
    synthesizeCapability("generation", { advertised: { kind: "generation", patch: { context: { window: -1 } }, guesses: [] }, catalogRead: true }),
  ).toThrow(/holds a value the leaf refuses/u);
});
