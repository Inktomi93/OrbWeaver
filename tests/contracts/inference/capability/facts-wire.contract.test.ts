// @subject packages/contracts/src/inference/capability/facts.ts
// The facts wire is generated from one walk of each block's schema: it carries every leaf the walk names exactly once,
// each with at least one attempt and at most one winner, with the leaf's own value schema on the fact and on each
// attempt. It refuses a leaf the block does not have, a missing or repeated leaf, an empty or twice-won leaf, a value
// the leaf refuses, a member outside its closed set and a source no stage is.
import type { Capability } from "@orb/contracts/inference";
import { capabilityFactsSchema, EMBEDDING_FLOOR, RERANK_FLOOR } from "@orb/contracts/inference";
import { makeCapability, makeCapabilityFacts } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const BLOCKS: readonly Capability[] = [makeCapability(), { kind: "embedding", embedding: EMBEDDING_FLOOR }, { kind: "rerank", rerank: RERANK_FLOOR }];

type WireLeaf = Readonly<Record<string, unknown>> & { readonly keys: readonly string[]; readonly member?: string };

function sameLeaf(left: WireLeaf, right: WireLeaf): boolean {
  return left.keys.join(">") === right.keys.join(">") && left.member === right.member;
}

/** The wire facts of the generation floor with the leaf `leaf` names replaced by it. */
function withLeaf(leaf: WireLeaf): unknown {
  const facts = makeCapabilityFacts(makeCapability());
  return { kind: facts.kind, leaves: facts.leaves.map((current) => (sameLeaf(current, leaf) ? leaf : current)) };
}

/** The wire facts of the generation floor with `leaf` added beside the walk's own. */
function plusLeaf(leaf: WireLeaf): unknown {
  const facts = makeCapabilityFacts(makeCapability());
  return { kind: facts.kind, leaves: [...facts.leaves, leaf] };
}

/** The leaves each block's walk is stated to carry, one label per leaf: its keys joined by a dot, and `#member` for a closed set's member. A leaf added to or dropped from a block edits this table. */
const WALKED_LEAVES = {
  generation: [
    "reasoning.mode",
    "reasoning.enabled",
    "reasoning.effortLevels",
    "reasoning.executionModes",
    "reasoning.budgetRange",
    "reasoning.budgetEffortLevels",
    "reasoning.displayModes",
    "reasoning.mandatory",
    "reasoning.offMode",
    "reasoning.offOnlySamplers",
    "reasoning.defaultEnabled",
    "reasoning.defaultEffort",
    "reasoning.replay",
    "reasoning.prefixBound",
    "reasoning.prefixEditSafe",
    "reasoning.supportsMaxTokens",
    "reasoning.inlineTags",
    "reasoning.seedable",
    "sampling",
    "samplingDefaults",
    "routeSamplingDefaults",
    "samplerSpellings",
    "maxStopSequences",
    "maxToolDefinitions",
    "verbosity",
    "logprobs",
    "fastMode",
    "inferenceGeo",
    "nativeApi",
    "unsentSamplers",
    "exclusiveSamplers",
    "input#text",
    "input#image",
    "input#video",
    "input#audio",
    "input#file",
    "tools",
    "output.maxTokens",
    "output.structured",
    "output.structuredLimitsFrom",
    "output.structuredLimits",
    "output.modalities#text",
    "output.modalities#image",
    "output.modalities#video",
    "output.modalities#audio",
    "output.modalities#file",
    "output.modalities#vector",
    "image",
    "context.window",
    "context.maxInputTokens",
    "context.sendsWindow",
    "context.trained",
    "contextCompression",
    "turns.assistantPrefill",
    "turns.midConversationSystem",
    "turns.historySystemRows",
    "turns.roleHandlingFloor",
    "turns.explicitPromptCache",
    "turns.promptCacheFormat",
    "turns.providerImplicitPromptCache",
    "turns.promptCacheRetentions",
    "turns.promptCacheKey",
    "turns.requestAutomaticPromptCache",
    "turns.disablesImplicitPromptCache",
    "turns.cacheRetentionRefresh",
    "turns.cacheRetentionSeconds",
    "turns.longCacheRetentionSeconds",
    "turns.cacheMinTokens",
    "turns.fixedCacheTtl",
    "turns.marksUnderCacheMinimum",
    "turns.promptCacheDefaultEnabled",
    "turns.cacheMarkersBillPayAsYouGo",
    "turns.clearAt",
    "turns.formatRefusedWithPrefill",
  ],
  embedding: [
    "dims",
    "mrl",
    "maxInputTokens",
    "maxBatchInputs",
    "input",
    "output",
    "instructionAware",
    "dtype",
    "localTextEncoding",
    "promptScaffold",
    "retrievalTaskType",
    "takesInputType",
    "inputTypes",
    "imageItem",
  ],
  rerank: ["maxInputTokens", "input", "instructionAware", "onnx"],
} as const satisfies Record<Capability["kind"], readonly string[]>;

function labelOf(leaf: { readonly keys: readonly string[]; readonly member?: string }): string {
  return `${leaf.keys.join(".")}${leaf.member === undefined ? "" : `#${leaf.member}`}`;
}

const STATED = { source: "advertised", role: "tier", step: 0, outcome: "stated", won: true } as const;
const WINDOW = { keys: ["context", "window"], outcome: "stated", value: 8192, attempts: [{ ...STATED, value: 8192 }] } as const;

test.each(BLOCKS.map((capability) => ({ kind: capability.kind, capability })))(
  "the $kind wire carries the stated leaves one for one",
  ({ kind, capability }) => {
    const facts = makeCapabilityFacts(capability);
    expect(facts.leaves.map(labelOf)).toEqual(WALKED_LEAVES[kind]);
    expect(capabilityFactsSchema.safeParse(facts).success).toBe(true);
    // A wire missing a leaf, or carrying none, is no record's facts.
    expect(capabilityFactsSchema.safeParse({ kind: facts.kind, leaves: facts.leaves.slice(1) }).success).toBe(false);
    expect(capabilityFactsSchema.safeParse({ kind: facts.kind, leaves: [] }).success).toBe(false);
  },
);

test("a repeated leaf, a leaf with no attempt and a leaf won twice are refused", () => {
  // The control: the same fact in its own place is taken.
  expect(capabilityFactsSchema.safeParse(withLeaf(WINDOW)).success).toBe(true);
  expect(capabilityFactsSchema.safeParse(plusLeaf(WINDOW)).success).toBe(false);
  // A repeat in place of another leaf keeps the count and still misses that leaf.
  const floor = makeCapabilityFacts(makeCapability());
  expect(capabilityFactsSchema.safeParse({ kind: floor.kind, leaves: [WINDOW, ...floor.leaves.slice(1)] }).success).toBe(false);
  expect(capabilityFactsSchema.safeParse(withLeaf({ ...WINDOW, outcome: "absent", value: undefined, attempts: [] })).success).toBe(false);
  expect(
    capabilityFactsSchema.safeParse(
      withLeaf({
        ...WINDOW,
        attempts: [
          { ...STATED, value: 4096 },
          { ...STATED, step: 1, value: 8192 },
        ],
      }),
    ).success,
  ).toBe(false);
  expect(
    capabilityFactsSchema.safeParse(
      withLeaf({
        ...WINDOW,
        attempts: [
          { ...STATED, won: false, value: 4096 },
          { ...STATED, step: 1, value: 8192 },
        ],
      }),
    ).success,
  ).toBe(true);
});

test("a leaf the block does not have is refused, a mark key among them", () => {
  expect(capabilityFactsSchema.safeParse(plusLeaf({ ...WINDOW, keys: ["context", "windowEstimated"], value: true })).success).toBe(false);
  expect(capabilityFactsSchema.safeParse(plusLeaf({ ...WINDOW, keys: ["context"] })).success).toBe(false);
  expect(capabilityFactsSchema.safeParse({ kind: "embedding", leaves: [WINDOW] }).success).toBe(false);
});

test("a value the leaf's own schema refuses is refused on the fact and on an attempt", () => {
  expect(capabilityFactsSchema.safeParse(withLeaf({ ...WINDOW, value: -1 })).success).toBe(false);
  expect(capabilityFactsSchema.safeParse(withLeaf({ ...WINDOW, attempts: [{ ...STATED, value: "wide" }] })).success).toBe(false);
});

test("a member outside its closed set and a source no stage is are refused", () => {
  const image = { keys: ["input"], member: "image", outcome: "stated", attempts: [STATED] } as const;
  expect(capabilityFactsSchema.safeParse(withLeaf(image)).success).toBe(true);
  expect(capabilityFactsSchema.safeParse(plusLeaf({ ...image, member: "audio" })).success).toBe(false);
  expect(capabilityFactsSchema.safeParse(withLeaf({ ...image, attempts: [{ ...STATED, source: "family-floor" }] })).success).toBe(false);
});
