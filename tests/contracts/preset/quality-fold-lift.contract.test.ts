// @subject packages/contracts/src/preset/index.ts
// The retired quality dial (v8 → v9 lift): a stored `params.quality` is folded into the explicit effort and temperature
// it used to supply, only where the preset states none, so every preset resolves as it did before the dial left.
import { DEFAULT_PROMPT_CONFIG, PROMPT_CONFIG_SCHEMA_VERSION, parsePromptConfig } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";

const V8 = 8;

function storedAtV8(params: Record<string, unknown>): unknown {
  return { ...DEFAULT_PROMPT_CONFIG, schemaVersion: V8, params };
}

test.each([
  { quality: "fast", effort: "minimal", temperature: 0.5 },
  { quality: "balanced", effort: "medium", temperature: 0.7 },
  { quality: "deep", effort: "high", temperature: 1 },
] as const)("a stored $quality quality lifts to effort $effort and temperature $temperature", ({ quality, effort, temperature }) => {
  const config = parsePromptConfig(storedAtV8({ quality }));
  expect(config.schemaVersion).toBe(PROMPT_CONFIG_SCHEMA_VERSION);
  expect(config.params).toStrictEqual({ effort, temperature });
});

test("a knob the preset states survives the fold; only the unstated one is filled", () => {
  const config = parsePromptConfig(storedAtV8({ quality: "deep", effort: "low" }));
  expect(config.params).toStrictEqual({ effort: "low", temperature: 1 });
});
