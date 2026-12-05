// @subject packages/inference-next/src/capability/record.ts
// The record's type is the block's type with a fact at every leaf, and its projection is the block again. Mutual
// assignability per block proves nothing was lost either way; it cannot catch a record that recursed to the wrong depth,
// because a wrong depth projects back perfectly. The per-class cases are the decisive half: `sampling` is one fact,
// `tools` is one field-merging fact, `turns` is a fact per cell, `input` is a fact per member. The runtime half, which
// holds the built record to the zod leaves, is `record.test.ts`.
import type {
  EmbeddingCapability,
  GenerationCapability,
  GenerationInputModality,
  RerankCapability,
  SamplingCapability,
  ToolsCapability,
  TurnsCapability,
} from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";
import type {
  Cells,
  EmbeddingFacts,
  EmbeddingValues,
  Fact,
  GenerationFacts,
  GenerationValues,
  LeafKeys,
  Members,
  RerankFacts,
  RerankValues,
  StatedFact,
} from "#inference-next/capability/record.ts";

type TurnCells = Extract<GenerationFacts["turns"], Cells<unknown>>["cells"];

test("each block's projection and the block are assignable both ways", () => {
  expectTypeOf<GenerationValues>().toExtend<GenerationCapability>();
  expectTypeOf<GenerationCapability>().toExtend<GenerationValues>();
  expectTypeOf<EmbeddingValues>().toExtend<EmbeddingCapability>();
  expectTypeOf<EmbeddingCapability>().toExtend<EmbeddingValues>();
  expectTypeOf<RerankValues>().toExtend<RerankCapability>();
  expectTypeOf<RerankCapability>().toExtend<RerankValues>();
});

test("sampling is one fact, because a stated set replaces whole", () => {
  expectTypeOf<GenerationFacts["sampling"]>().toEqualTypeOf<StatedFact<SamplingCapability>>();
});

test("tools is one fact that is stated or absent as a whole", () => {
  expectTypeOf<GenerationFacts["tools"]>().toEqualTypeOf<Fact<ToolsCapability>>();
});

test("turns is a fact per cell, required cells always stated, inside a group the record always opens", () => {
  expectTypeOf<GenerationFacts["turns"]>().toExtend<Cells<unknown>>();
  expectTypeOf<GenerationFacts["turns"]["outcome"]>().toEqualTypeOf<"stated">();
  expectTypeOf<TurnCells["assistantPrefill"]>().toEqualTypeOf<StatedFact<boolean>>();
  expectTypeOf<TurnCells["roleHandlingFloor"]>().toEqualTypeOf<StatedFact<TurnsCapability["roleHandlingFloor"]>>();
  expectTypeOf<TurnCells["promptCacheKey"]>().toEqualTypeOf<Fact<boolean>>();
});

test("input is a fact per member of its closed set", () => {
  expectTypeOf<GenerationFacts["input"]>().toEqualTypeOf<Members<GenerationInputModality>>();
});

test("a leaf key tuple names a fact, never a per-cell level or a mark", () => {
  expectTypeOf<readonly ["context", "window"]>().toExtend<LeafKeys<"generation">>();
  expectTypeOf<readonly ["turns", "assistantPrefill"]>().toExtend<LeafKeys<"generation">>();
  expectTypeOf<readonly ["input"]>().toExtend<LeafKeys<"generation">>();
  expectTypeOf<readonly ["sampling"]>().toExtend<LeafKeys<"generation">>();
  expectTypeOf<readonly ["dims"]>().toExtend<LeafKeys<"embedding">>();
  expectTypeOf<readonly ["reasoning"]>().not.toExtend<LeafKeys<"generation">>();
  expectTypeOf<readonly ["sampling", "temperature"]>().not.toExtend<LeafKeys<"generation">>();
  expectTypeOf<readonly ["context", "windowEstimated"]>().not.toExtend<LeafKeys<"generation">>();
  expectTypeOf<readonly ["dimsEstimated"]>().not.toExtend<LeafKeys<"embedding">>();
  expectTypeOf<readonly ["context", "window"]>().not.toExtend<LeafKeys<"embedding">>();
});

test("a mark is no leaf of the record", () => {
  expectTypeOf<keyof GenerationFacts>().not.toExtend<"modalitiesEstimated" | "turnsEstimated">();
  expectTypeOf<"windowEstimated">().not.toExtend<keyof Extract<GenerationFacts["context"], Cells<unknown>>["cells"]>();
  expectTypeOf<"dimsEstimated">().not.toExtend<keyof EmbeddingFacts>();
  expectTypeOf<"windowEstimated">().not.toExtend<keyof RerankFacts>();
});
