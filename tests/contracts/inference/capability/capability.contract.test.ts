import {
  capabilitySchema,
  EMBEDDING_FLOOR,
  GENERATION_FLOOR,
  generationCapabilitySchema,
  modelKindSchema,
  RERANK_FLOOR,
  TASK_DEFS,
  TASKS,
  tasksOfKind,
} from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

test("canonical capability floors retain their complete payloads through parsing and serialization", () => {
  for (const input of [
    { kind: "generation", generation: GENERATION_FLOOR },
    { kind: "embedding", embedding: EMBEDDING_FLOOR },
    { kind: "rerank", rerank: RERANK_FLOOR },
  ]) {
    const parsed = capabilitySchema.parse(input);
    expect(parsed).toEqual(input);
    expect(capabilitySchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  }
});

test("capabilities refuse missing, mismatched and unknown discriminators or payloads", () => {
  expect(capabilitySchema.parse({ kind: "embedding", embedding: EMBEDDING_FLOOR }).kind).toBe("embedding");
  for (const input of [
    { kind: "generation" },
    { kind: "embedding", generation: GENERATION_FLOOR },
    { kind: "rerank", embedding: EMBEDDING_FLOOR },
    { kind: "image", generation: GENERATION_FLOOR },
    { generation: GENERATION_FLOOR },
  ]) {
    expect(capabilitySchema.safeParse(input).success).toBe(false);
  }
});

test("a rerank window is a positive whole token count and its inputs come from the closed modality vocabulary", () => {
  // The window bounds the client-side pair clamp: a zero window would clamp every pair to nothing and score it anyway.
  for (const maxInputTokens of [0, -512, 512.5]) {
    expect(capabilitySchema.safeParse({ kind: "rerank", rerank: { ...RERANK_FLOOR, maxInputTokens } }).success).toBe(false);
  }
  expect(capabilitySchema.safeParse({ kind: "rerank", rerank: { ...RERANK_FLOOR, input: ["hologram"] } }).success).toBe(false);
  expect(capabilitySchema.parse({ kind: "rerank", rerank: { ...RERANK_FLOOR, maxInputTokens: 8192, input: ["text", "image"] } })).toMatchObject({
    rerank: { maxInputTokens: 8192, input: ["text", "image"] },
  });
});

test("a generation context window is a positive token count", () => {
  // A zero window reads as a real limit: every history fit would refuse or truncate to nothing.
  for (const window of [0, -4096]) {
    expect(generationCapabilitySchema.safeParse({ ...GENERATION_FLOOR, context: { window } }).success).toBe(false);
  }
  expect(generationCapabilitySchema.parse({ ...GENERATION_FLOOR, context: { window: 8192 } }).context.window).toBe(8192);
});

// Only procedure outputs parse a capability, so another kind's payload is a producer defect, not stored residue.
test("a capability refuses another kind's payload", () => {
  expect(capabilitySchema.safeParse({ kind: "embedding", embedding: EMBEDDING_FLOOR, generation: GENERATION_FLOOR }).error?.issues).toMatchObject([
    { code: "unrecognized_keys", keys: ["generation"] },
  ]);
  expect(capabilitySchema.parse({ kind: "embedding", embedding: EMBEDDING_FLOOR })).toEqual({ kind: "embedding", embedding: EMBEDDING_FLOOR });
});

// 4647: a generation row may declare only what a request path carries. Audio and file attachments are carried (4114);
// `vector` is an embedding output that no chat turn can send.
test("generation input refuses a modality no turn routes, and a stored guess list states nothing", () => {
  for (const modality of ["audio", "file"]) {
    expect(generationCapabilitySchema.safeParse({ ...GENERATION_FLOOR, input: ["text", modality] }).success).toBe(true);
  }
  expect(generationCapabilitySchema.safeParse({ ...GENERATION_FLOOR, input: ["text", "vector"] }).success).toBe(false);
  // A row stored before the marks died may hold the old per-member guess list; the block reads it as no key at all,
  // because a member's guess now lives on its own fact.
  const parsed = generationCapabilitySchema.parse({ ...GENERATION_FLOOR, input: ["text", "image"], modalitiesEstimated: ["image"] });
  expect(parsed).toEqual({ ...GENERATION_FLOOR, input: ["text", "image"] });
});

test("the canonical kinds parse and partition all production tasks", () => {
  for (const kind of modelKindSchema.options) {
    expect(modelKindSchema.parse(kind)).toBe(kind);
    expect(tasksOfKind(kind).length).toBeGreaterThan(0);
  }
  expect(modelKindSchema.safeParse("image").success).toBe(false);
  expect(modelKindSchema.safeParse("").success).toBe(false);
  for (const task of TASKS) {
    expect(modelKindSchema.safeParse(TASK_DEFS[task].kind).success).toBe(true);
  }
  expect(modelKindSchema.options.flatMap((kind) => tasksOfKind(kind)).toSorted()).toEqual([...TASKS].toSorted());
});
