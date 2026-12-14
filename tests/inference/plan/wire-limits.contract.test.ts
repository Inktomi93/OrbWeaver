// @subject packages/contracts/src/inference/wire-limits.ts
// The grammar ceilings a model's capability states: each vendor's published table, the row shape that carries
// every ceiling the plan enforces, and the field-by-field merge of a row's own ceilings over its vendor's table.
import type { WireSchemaLimits } from "@orb/contracts/inference";
import { generationCapabilitySchema, WIRE_SUBSETS } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { effectiveStructuredLimits } from "#inference/plan/wire-limits.ts";

// platform.claude.com/docs/en/build-with-claude/structured-outputs, "Schema complexity limits": 20 strict tools per
// request, 24 optional parameters and 16 union-typed parameters across every strict schema.
test("the Anthropic grammar table states the three ceilings its docs publish and no other", () => {
  expect(WIRE_SUBSETS["anthropic-format"].limits).toEqual({ maxOptionalProps: 24, maxUnionProps: 16, maxStrictTools: 20 });
});

// developers.openai.com/api/docs/guides/structured-outputs, "Objects have limitations on nesting depth and size": 5000
// object properties, 10 nesting levels, 120000 characters of names, 1000 enum values, and 15000 characters for one
// string enum past 250 values.
test("the OpenAI grammar table states the five ceilings its docs publish and no other", () => {
  expect(WIRE_SUBSETS["strict-compatible"].limits).toEqual({
    maxObjectProps: 5000,
    maxDepth: 10,
    maxEnumValues: 1000,
    maxNameChars: 120_000,
    maxLongEnumChars: 15_000,
  });
});

const ROW_CEILINGS = {
  maxOptionalProps: 1,
  maxUnionProps: 2,
  maxStrictTools: 3,
  maxObjectProps: 4,
  maxDepth: 5,
  maxEnumValues: 6,
  maxNameChars: 7,
  maxLongEnumChars: 8,
} satisfies Required<WireSchemaLimits>;

test("a row states every ceiling the plan enforces, and each survives the capability parse", () => {
  const row = {
    reasoning: { mode: "none", enabled: false },
    sampling: {},
    input: ["text"],
    output: { maxTokens: { min: 1, max: 4096 }, structured: ["schema"], structuredLimits: ROW_CEILINGS, modalities: ["text"] },
    context: { window: 8192 },
  };
  expect(generationCapabilitySchema.parse(row).output.structuredLimits).toEqual(ROW_CEILINGS);
});

test("a row's own ceilings replace only the fields it states of its vendor's table", () => {
  expect(effectiveStructuredLimits("strict-compatible", { maxDepth: 3, maxLongEnumChars: 100 })).toEqual({
    maxObjectProps: 5000,
    maxDepth: 3,
    maxEnumValues: 1000,
    maxNameChars: 120_000,
    maxLongEnumChars: 100,
  });
  expect(effectiveStructuredLimits(undefined, { maxOptionalProps: 0 })).toEqual({ maxOptionalProps: 0 });
  expect(effectiveStructuredLimits(undefined, undefined)).toBeUndefined();
});
