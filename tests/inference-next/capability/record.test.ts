// @subject packages/inference-next/src/capability/record.ts
// @subject packages/inference-next/src/capability/synthesize.ts
// The fact record at runtime. The fold's record holds exactly the zod leaves of its block, at the depth
// `LEAF_GRANULARITY` declares, with no mark among them; a generated capability survives the trip into the record and
// back, marks included; each leaf names the source that won it, whether a tier stated it, a measurement did or a
// derivation computed it; and a stage adds an attempt only where it moved something. The type half is
// `record.test-d.ts`.
import type { Capability, CapabilityBlockName } from "@orb/contracts/inference";
import {
  capabilityOverrideSchema,
  embeddingCapabilitySchema,
  generationCapabilitySchema,
  granularityOf,
  rerankCapabilitySchema,
} from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { markedGenerationCapabilities } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import { z } from "zod";
import type { CapabilityRecord } from "#inference-next/capability/record.ts";
import { attemptsAt, factsOf, MARK_ROWS, restate, valuesOf, winnerAt, wireSourceOf } from "#inference-next/capability/record.ts";
import { synthesizeCapability } from "#inference-next/capability/synthesize.ts";

const BLOCK_SCHEMAS = {
  generation: generationCapabilitySchema,
  embedding: embeddingCapabilitySchema,
  rerank: rerankCapabilitySchema,
} satisfies Record<CapabilityBlockName, z.ZodObject>;

const CURATED_WINDOW = 400_000;
const CURATED_CAP = 128_000;

type Path = readonly string[];
const pathText = (path: Path): string => path.join(" > ");

/** Every leaf of a zod object, recursing into every object and naming each member of a closed set. */
function zodLeaves(schema: z.ZodObject, prefix: Path = []): readonly Path[] {
  return Object.entries<unknown>(schema.shape).flatMap(([key, field]) => {
    const inner: unknown = field instanceof z.ZodOptional ? field.unwrap() : field;
    const path = [...prefix, key];
    if (inner instanceof z.ZodObject) {
      return zodLeaves(inner, path);
    }
    if (inner instanceof z.ZodArray && inner.element instanceof z.ZodEnum) {
      return inner.element.options.map((member) => [...path, String(member)]);
    }
    return [path];
  });
}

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

function isPrefix(prefix: Path, path: Path): boolean {
  return prefix.length <= path.length && prefix.every((key, index) => key === path[index]);
}

function floorRecord(kind: CapabilityBlockName): CapabilityRecord {
  return synthesizeCapability(kind, { catalogRead: false }).record;
}

test.each(["generation", "embedding", "rerank"] as const)("the %s record holds exactly its zod leaves, at the declared depth, and no mark", (kind) => {
  const record = floorRecord(kind);
  const facts = recordFacts(record.facts);
  const marks = MARK_ROWS.filter((row) => row.block === kind).map((row) => row.mark);
  const leaves = zodLeaves(BLOCK_SCHEMAS[kind]).filter((leaf) => !marks.some((mark) => isPrefix(mark, leaf)));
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
    expect(
      nonEmpty(marks).some((mark) => isPrefix(mark, fact.path)),
      pathText(fact.path),
    ).toBe(false);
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

test("a generated capability, marks included, survives the trip into the record and back", () => {
  const reached = new Set<string>();
  fc.assert(
    fc.property(markedGenerationCapabilities, (generation) => {
      const capability: Capability = { kind: "generation", generation };
      for (const mark of ["windowEstimated", "windowDeclared", "inputDerived"] as const) {
        if (generation.context[mark] === true) {
          reached.add(mark);
        }
      }
      for (const mark of ["maxTokensEstimated", "maxTokensDeclared"] as const) {
        if (generation.output[mark] === true) {
          reached.add(mark);
        }
      }
      for (const mark of ["modalitiesEstimated", "turnsEstimated", "tools"] as const) {
        if (generation[mark] !== undefined) {
          reached.add(mark);
        }
      }
      expect(valuesOf(factsOf(capability, "curated"))).toEqual(capability);
    }),
  );
  // The sample reached every mark the record derives, and a field-merged block.
  expect(reached.size).toBe(8);
});

test("a stated, a measured and a derived leaf each name the source that won it", () => {
  const curated = capabilityOverrideSchema.parse({
    generation: { context: { window: CURATED_WINDOW, inputDerived: true }, output: { maxTokens: { min: 1, max: CURATED_CAP } } },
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
    inputDerived: true,
  });

  // The control: the same row without the derivation mark derives nothing.
  const unmarked = capabilityOverrideSchema.parse({ generation: { context: { window: CURATED_WINDOW }, output: { maxTokens: { min: 1, max: CURATED_CAP } } } });
  const plain = synthesizeCapability("generation", { curated: [unmarked], catalogRead: false }).record;
  expect(plain.kind === "generation" ? winnerAt(plain, ["context", "maxInputTokens"]) : undefined).toMatchObject({ source: "kind-floor", outcome: "absent" });
});

test("a guessed window derives no input cap, and a server's guess stays a guess on the same source", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { context: { inputDerived: true }, output: { maxTokens: { min: 1, max: CURATED_CAP } } } });
  const advertised = { context: { window: CURATED_WINDOW, windowEstimated: true } };
  const { record } = synthesizeCapability("generation", { curated: [curated], advertised, catalogRead: true });
  if (record.kind !== "generation") {
    throw new Error("a generation fold wrote another kind");
  }
  expect(winnerAt(record, ["context", "window"])).toMatchObject({ source: "advertised", outcome: "estimated", value: CURATED_WINDOW });
  expect(winnerAt(record, ["context", "maxInputTokens"])).toMatchObject({ source: "kind-floor", outcome: "absent" });
  const projected = valuesOf(record);
  expect(projected.kind === "generation" ? projected.generation.context : undefined).toEqual({ window: CURATED_WINDOW, windowEstimated: true });
});

test("a stage adds an attempt only where it moved a value or a mark", () => {
  const curated = capabilityOverrideSchema.parse({ generation: { context: { window: CURATED_WINDOW } } });
  const { record } = synthesizeCapability("generation", { curated: [curated], catalogRead: false });
  if (record.kind !== "generation") {
    throw new Error("a generation fold wrote another kind");
  }
  const before = attemptsAt(record, ["context", "window"]).length;
  const unchanged = restate(record, "route", valuesOf(record));
  expect(unchanged.kind === "generation" ? attemptsAt(unchanged, ["context", "window"]).length : 0).toBe(before);

  // A served window a route runs below the stated one, the shape the served-window stage hands back.
  const folded = generationOf(valuesOf(record)).generation;
  const served = restate(record, "served-window", { kind: "generation", generation: { ...folded, context: { window: 4096, windowEstimated: true } } });
  expect(served.kind === "generation" ? winnerAt(served, ["context", "window"]) : undefined).toMatchObject({
    source: "served-window",
    outcome: "estimated",
    value: 4096,
  });
  expect(served.kind === "generation" ? attemptsAt(served, ["context", "window"]).length : 0).toBe(before + 1);
  const projected = valuesOf(served);
  expect(projected.kind === "generation" ? projected.generation.context : undefined).toEqual({ window: 4096, windowEstimated: true });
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
  const guessed = restate(record, "served-window", {
    kind: "generation",
    generation: { ...stated.generation, context: { window: CURATED_WINDOW, windowEstimated: true } },
  });
  expect(guessed.kind === "generation" ? winnerAt(guessed, ["context", "window"]) : undefined).toMatchObject({
    source: "served-window",
    outcome: "estimated",
    value: CURATED_WINDOW,
  });
  expect(generationOf(valuesOf(guessed)).generation.context.windowEstimated).toBe(true);
});

test("a declared window the declaration itself marks a guess is a guess, and not declared", () => {
  const { record } = synthesizeCapability("generation", {
    declared: { generation: { context: { window: CURATED_WINDOW, windowEstimated: true } } },
    catalogRead: false,
  });
  expect(generationOf(valuesOf(record)).generation.context).toEqual({ window: CURATED_WINDOW, windowEstimated: true });
  // The control: the same declaration stated plainly is declared.
  const plain = synthesizeCapability("generation", { declared: { generation: { context: { window: CURATED_WINDOW } } }, catalogRead: false }).record;
  expect(generationOf(valuesOf(plain)).generation.context).toEqual({ window: CURATED_WINDOW, windowDeclared: true });
});

test("a model list with no row is a miss on every leaf but the turn cells, and a miss never wins", () => {
  const { record } = synthesizeCapability("generation", { catalogRead: true });
  if (record.kind !== "generation") {
    throw new Error("a generation fold wrote another kind");
  }
  expect(attemptsAt(record, ["context", "window"]).map(({ source, outcome, won }) => ({ source, outcome, won }))).toEqual([
    { source: "kind-floor", outcome: "estimated", won: true },
    { source: "advertised", outcome: "catalog-miss", won: false },
  ]);
  expect(attemptsAt(record, ["input"]).filter((attempt) => attempt.outcome === "catalog-miss")).toHaveLength(3);
  expect(attemptsAt(record, ["turns"]).filter((attempt) => attempt.outcome === "catalog-miss")).toEqual([]);
  expect(attemptsAt(record, ["turns"]).length).toBeGreaterThan(0);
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

test("an absent optional block stays absent through the record", () => {
  const { turns: _turns, turnsEstimated: _guessedCells, ...generation } = generationOf(valuesOf(floorRecord("generation"))).generation;
  const capability: Capability = { kind: "generation", generation };
  expect(valuesOf(factsOf(capability, "curated"))).toEqual(capability);
});

test("embedding and rerank values, marks included, survive the trip into the record and back", () => {
  const embedding: Capability = {
    kind: "embedding",
    embedding: {
      dims: 768,
      mrl: true,
      maxInputTokens: 8192,
      input: ["text"],
      output: ["vector"],
      instructionAware: true,
      windowEstimated: true,
      dimsEstimated: true,
    },
  };
  const rerank: Capability = { kind: "rerank", rerank: { maxInputTokens: 2048, input: ["text"], instructionAware: false, windowEstimated: true } };
  expect(valuesOf(factsOf(embedding, "advertised"))).toEqual(embedding);
  expect(valuesOf(factsOf(rerank, "advertised"))).toEqual(rerank);
});

test("a stage cannot turn one kind's record into another kind", () => {
  expect(() => restate(floorRecord("generation"), "route", valuesOf(floorRecord("rerank")))).toThrow(/turned a generation capability into a rerank one/u);
});

test("a patch value the leaf's own schema refuses never reaches the record", () => {
  expect(() => synthesizeCapability("generation", { advertised: { context: { window: -1 } }, catalogRead: true })).toThrow(/holds a value the leaf refuses/u);
});

test("a derivation has no wire source, and every other source is its own", () => {
  expect(wireSourceOf("input-limit")).toBeUndefined();
  expect(wireSourceOf("rerank-min-window")).toBeUndefined();
  expect(wireSourceOf("served-window")).toBe("served-window");
});
