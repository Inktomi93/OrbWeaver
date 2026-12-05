// @subject packages/contracts/src/inference/capability/facts.ts
// The facts wire is generated from one walk of each block's schema: it takes a fact at every leaf the walk names, with
// the leaf's own value schema on the fact and on each attempt, and it refuses a leaf the block does not have, a value
// the leaf refuses, a member outside its closed set and a source no stage is.
import type { Capability } from "@orb/contracts/inference";
import { capabilityFactsSchema, EMBEDDING_FLOOR, RERANK_FLOOR } from "@orb/contracts/inference";
import { makeCapability, makeCapabilityFacts } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const BLOCKS: readonly Capability[] = [makeCapability(), { kind: "embedding", embedding: EMBEDDING_FLOOR }, { kind: "rerank", rerank: RERANK_FLOOR }];

/** The wire facts of the generation floor with one leaf replaced by `leaf`. */
function withLeaf(leaf: Readonly<Record<string, unknown>>): unknown {
  const facts = makeCapabilityFacts(makeCapability());
  return { kind: facts.kind, leaves: [...facts.leaves, leaf] };
}

const STATED = { source: "advertised", role: "tier", step: 0, outcome: "stated", won: true } as const;

test.each(BLOCKS.map((capability) => ({ kind: capability.kind, capability })))("the $kind wire takes a fact at every leaf", ({ capability }) => {
  const facts = makeCapabilityFacts(capability);
  expect(facts.leaves.length).toBeGreaterThan(0);
  expect(capabilityFactsSchema.safeParse(facts).success).toBe(true);
});

test("a leaf the block does not have is refused, a mark key among them", () => {
  const window = { keys: ["context", "window"], outcome: "stated", value: 8192, attempts: [{ ...STATED, value: 8192 }] };
  // The control: the same fact at a real leaf is taken.
  expect(capabilityFactsSchema.safeParse(withLeaf(window)).success).toBe(true);
  expect(capabilityFactsSchema.safeParse(withLeaf({ ...window, keys: ["context", "windowEstimated"], value: true, attempts: [] })).success).toBe(false);
  expect(capabilityFactsSchema.safeParse(withLeaf({ ...window, keys: ["context"] })).success).toBe(false);
  expect(capabilityFactsSchema.safeParse({ kind: "embedding", leaves: [window] }).success).toBe(false);
});

test("a value the leaf's own schema refuses is refused on the fact and on an attempt", () => {
  const window = { keys: ["context", "window"], outcome: "stated", value: 8192, attempts: [{ ...STATED, value: 8192 }] };
  expect(capabilityFactsSchema.safeParse(withLeaf({ ...window, value: -1 })).success).toBe(false);
  expect(capabilityFactsSchema.safeParse(withLeaf({ ...window, attempts: [{ ...STATED, value: "wide" }] })).success).toBe(false);
});

test("a member outside its closed set and a source no stage is are refused", () => {
  const image = { keys: ["input"], member: "image", outcome: "stated", attempts: [STATED] };
  expect(capabilityFactsSchema.safeParse(withLeaf(image)).success).toBe(true);
  expect(capabilityFactsSchema.safeParse(withLeaf({ ...image, member: "audio" })).success).toBe(false);
  expect(capabilityFactsSchema.safeParse(withLeaf({ ...image, attempts: [{ ...STATED, source: "family-floor" }] })).success).toBe(false);
});
