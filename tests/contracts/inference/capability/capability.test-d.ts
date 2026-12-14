import type {
  Capability,
  capabilitySchema,
  EmbeddingCapability,
  GenerationCapability,
  RerankCapability,
  SAMPLING_SET_FIELDS,
  SamplerKnob,
  SamplingCapability,
} from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";
import type { z } from "zod";

test("the public capability parser preserves each kind's exact output", () => {
  expectTypeOf<z.output<typeof capabilitySchema>>().toEqualTypeOf<Capability>();
  expectTypeOf<Extract<Capability, { kind: "generation" }>["generation"]>().toEqualTypeOf<GenerationCapability>();
  expectTypeOf<Extract<Capability, { kind: "embedding" }>["embedding"]>().toEqualTypeOf<EmbeddingCapability>();
  expectTypeOf<Extract<Capability, { kind: "rerank" }>["rerank"]>().toEqualTypeOf<RerankCapability>();
  expectTypeOf<{ kind: "embedding"; rerank: RerankCapability }>().not.toExtend<Capability>();
});

test("an exclusion pair is typed in the sampler-knob union on both members", () => {
  expectTypeOf<NonNullable<GenerationCapability["exclusiveSamplers"]>[number]>().toEqualTypeOf<[SamplerKnob, SamplerKnob]>();
});

test("the stated sampler set holds only knobs and the fields a request carries beside them", () => {
  expectTypeOf<Exclude<keyof SamplingCapability, SamplerKnob | (typeof SAMPLING_SET_FIELDS)[number]>>().toEqualTypeOf<never>();
});
