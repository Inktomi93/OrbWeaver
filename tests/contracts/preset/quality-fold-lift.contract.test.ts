// @subject packages/contracts/src/preset/index.ts
// The retired quality dial (v8 → v9 lift): a preset drops its stored `params.quality` and writes no effort or temperature
// of its own, because a background role reads both from its preset (owner ruling: the fold stays on message variants).
import { DEFAULT_PROMPT_CONFIG, PROMPT_CONFIG_SCHEMA_VERSION, parsePromptConfig, rolePresetParamsOf } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";

const V8 = 8;

function storedAtV8(params: Record<string, unknown>): unknown {
  return { ...DEFAULT_PROMPT_CONFIG, schemaVersion: V8, params };
}

test.each(["fast", "balanced", "deep"] as const)("a stored %s quality is dropped and the preset states nothing in its place", (quality) => {
  const config = parsePromptConfig(storedAtV8({ quality }));
  expect(config.schemaVersion).toBe(PROMPT_CONFIG_SCHEMA_VERSION);
  expect(config.params).toStrictEqual({});
  // A background role reads the role-scoped fields of its preset; a deep preset must not hand it a high effort.
  expect(rolePresetParamsOf(config.params)).toStrictEqual({});
});

test("a knob the preset states survives the lift; the quality beside it adds nothing", () => {
  const config = parsePromptConfig(storedAtV8({ quality: "deep", effort: "low" }));
  expect(config.params).toStrictEqual({ effort: "low" });
});
