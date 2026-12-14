// What a turn's role handling runs at and what a task still needs of a model. A STATED floor clamps the preset knob to
// stricter only; an ESTIMATED floor clamps nothing and lets the knob run as chosen. A requirement verdict names every
// unmet clause, and a vector or rerank model asked for a generation clause is the wrong kind.
// @subject packages/contracts/src/inference/capability/reads.ts
// @subject packages/client/src/features/preset/lib/reads.ts

import {
  capabilitySchema,
  clampRoleHandling,
  EMBEDDING_FLOOR,
  embeddingCapabilitySchema,
  isStricterRoleHandling,
  RERANK_FLOOR,
  requirementClauses,
  requirementMet,
  rerankCapabilitySchema,
  roleLevelFor,
  TURNS_FLOOR,
  turnsLevelFor,
} from "@orb/contracts/inference";
import { makeCapability, makeGenerationCapability, makeGenerationRead } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { userRoleHandlingOptions } from "#client/features/preset/lib/reads.ts";

const ESTIMATED_FLOOR = [{ keys: ["turns", "roleHandlingFloor"] }];

test("the stricter of the floor and the knob runs, and an unset knob runs the floor", () => {
  expect(clampRoleHandling("semi-strict", "none")).toBe("semi-strict");
  expect(clampRoleHandling("semi-strict", "strict")).toBe("strict");
  expect(clampRoleHandling("merge", undefined)).toBe("merge");
  expect(clampRoleHandling("merge", "merge")).toBe("merge");
  expect(isStricterRoleHandling("strict", "none")).toBe(true);
  expect(isStricterRoleHandling("none", "strict")).toBe(false);
  expect(isStricterRoleHandling("merge", "merge")).toBe(false);
});

test("a stated floor stays the floor whatever the knob says, and an estimated floor hands the knob back as chosen", () => {
  const capability = makeGenerationCapability({
    turns: { ...TURNS_FLOOR, roleHandlingFloor: "semi-strict", midConversationSystem: false, historySystemRows: false },
  });
  const stated = makeGenerationRead(capability);
  expect(turnsLevelFor(stated, "none").roleHandlingFloor).toBe("semi-strict");
  expect(turnsLevelFor(stated, undefined).roleHandlingFloor).toBe("semi-strict");
  const estimated = makeGenerationRead(capability, { estimated: ESTIMATED_FLOOR });
  expect(turnsLevelFor(estimated, "none").roleHandlingFloor).toBe("none");
  // An unset knob on an estimated floor still runs the fail-closed floor.
  expect(turnsLevelFor(estimated, undefined).roleHandlingFloor).toBe("semi-strict");
});

test("the level a turn runs clamps the knob on a stated floor and lets it through on an estimated one", () => {
  const capability = makeGenerationCapability({
    turns: { ...TURNS_FLOOR, roleHandlingFloor: "merge", midConversationSystem: false, historySystemRows: false },
  });
  const stated = makeGenerationRead(capability);
  expect(roleLevelFor(stated, "none")).toBe("merge");
  expect(roleLevelFor(stated, "strict")).toBe("strict");
  expect(roleLevelFor(stated, undefined)).toBe("merge");
  const estimated = makeGenerationRead(capability, { estimated: ESTIMATED_FLOOR });
  expect(roleLevelFor(estimated, "none")).toBe("none");
  expect(roleLevelFor(estimated, "strict")).toBe("strict");
  expect(roleLevelFor(estimated, undefined)).toBe("merge");
});

test("a system row rides where the model states it may, or where the cell is only a guess", () => {
  const capability = makeGenerationCapability({
    turns: { ...TURNS_FLOOR, roleHandlingFloor: "strict", midConversationSystem: false, historySystemRows: false },
  });
  expect(turnsLevelFor(makeGenerationRead(capability), undefined)).toMatchObject({ midConversationSystem: false, historySystemRows: false });
  const guessed = makeGenerationRead(capability, { estimated: [{ keys: ["turns", "midConversationSystem"] }, { keys: ["turns", "historySystemRows"] }] });
  expect(turnsLevelFor(guessed, undefined)).toMatchObject({ midConversationSystem: true, historySystemRows: true });
  const stated = makeGenerationCapability({ turns: { ...TURNS_FLOOR, roleHandlingFloor: "strict", midConversationSystem: true, historySystemRows: true } });
  expect(turnsLevelFor(makeGenerationRead(stated), undefined)).toMatchObject({ midConversationSystem: true, historySystemRows: true });
});

test("the preset's role-handling choices start at the model's floor and never offer the model-only level", () => {
  expect(userRoleHandlingOptions("none")).toEqual(["none", "merge", "semi-strict", "strict"]);
  expect(userRoleHandlingOptions("semi-strict")).toEqual(["semi-strict", "strict"]);
  expect(userRoleHandlingOptions("strict")).toEqual(["strict"]);
});

const TEXT_IN_TEXT_OUT = { input: ["text"], output: ["text"] } as const;

test("a verdict names each clause a generation model leaves unmet, and passes when none is", () => {
  const model = makeCapability(makeGenerationCapability({ input: ["text"], output: { modalities: ["text"], maxTokens: { min: 1, max: 100 } } }));
  expect(requirementMet(model, undefined)).toEqual({ ok: true });
  expect(requirementMet(model, TEXT_IN_TEXT_OUT)).toEqual({ ok: true });
  expect(requirementMet(model, { input: ["image"], output: ["image"], tools: true, structured: ["schema"] })).toEqual({
    ok: false,
    missing: ["input:image", "output:image", "tools", "structured"],
  });
});

test("a model that states no structured carrier never satisfies a task that needs one, and one that states the carrier does", () => {
  const stated = makeCapability(makeGenerationCapability({ output: { modalities: ["text"], maxTokens: { min: 1, max: 100 }, structured: ["schema"] } }));
  expect(requirementMet(stated, { structured: ["schema", "json-object"] })).toEqual({ ok: true });
  const none = makeCapability(makeGenerationCapability({ output: { modalities: ["text"], maxTokens: { min: 1, max: 100 } } }));
  expect(requirementMet(none, { structured: ["schema"] })).toEqual({ ok: false, missing: ["structured"] });
});

test("a vector or rerank model is the wrong kind for a generation clause, and still answers the input clause it can", () => {
  const embedding = capabilitySchema.parse({ kind: "embedding", embedding: embeddingCapabilitySchema.parse({ ...EMBEDDING_FLOOR, input: ["text"] }) });
  const rerank = capabilitySchema.parse({ kind: "rerank", rerank: rerankCapabilitySchema.parse({ ...RERANK_FLOOR, input: ["text"] }) });
  for (const capability of [embedding, rerank]) {
    expect(requirementMet(capability, { input: ["text"] })).toEqual({ ok: true });
    expect(requirementMet(capability, { input: ["image"], output: ["text"] })).toEqual({ ok: false, missing: ["input:image", "kind:generation"] });
    expect(requirementMet(capability, { tools: true })).toEqual({ ok: false, missing: ["kind:generation"] });
  }
});

test("a requirement lists every clause a verdict on it can name, in the verdict's spelling", () => {
  expect(requirementClauses({ input: ["text", "image"], output: ["text"], tools: true, structured: ["schema"] })).toEqual([
    "input:text",
    "input:image",
    "output:text",
    "tools",
    "structured",
    "kind:generation",
  ]);
  expect(requirementClauses({ input: ["image"] })).toEqual(["input:image"]);
});
