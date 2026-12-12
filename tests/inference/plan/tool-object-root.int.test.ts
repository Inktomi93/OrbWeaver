// @subject packages/inference/src/plan/structured.ts
// A tool's input root is one object of named fields on every wire. A payload the plan would carry as a tool, whose
// root is a union or not an object, is refused by name before the request; and the RPG extraction schema of a game with
// several write groups now fits the Anthropic grammar the agent-sdk plan holds it to.

import { describeWireSchemaViolation, OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { ExtractionRefs } from "@orb/contracts/rpg";
import { constrainExtractionSchema, rpgExtractionSchema } from "@orb/contracts/rpg";
import { planStructuredFor } from "@orb/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import { ANSWER_FORMAT, planRoute } from "./plan.fixtures.ts";

const STRUCTURED_CAPABILITY = { output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema" as const], modalities: ["text" as const] } };

// A schema metadata key rides into the projected root beside its own `type` and `properties`.
const UNION_ROOT = { name: "answer", schema: projectJsonSchema(z.strictObject({ answer: z.string() }).meta({ anyOf: [{ required: ["answer"] }] })) };
const ARRAY_ROOT = { name: "answer", schema: projectJsonSchema(z.array(z.string())) };

test("a payload carried as a tool with a union or non-object root is refused by name, and an object root plans on the same tool vehicle", async () => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId: OPENAI_PROVIDER_ID, model: "gpt-5.5", capability: STRUCTURED_CAPABILITY });
  // Only the tool vehicles stay, so every candidate is a schema offered as a tool's input.
  const toolOnly = { withheld: ["response-format" as const] };
  expect(UNION_ROOT.schema).toMatchObject({ type: "object", anyOf: [{ required: ["answer"] }] });

  // Each tool vehicle the route offers names the same reason.
  const union = planStructuredFor(route.connection, { ...toolOnly, formats: [UNION_ROOT] });
  expect(union).toEqual({
    ok: false,
    violations: [
      { kind: "refused-keyword", mode: "strict-compatible", keyword: "anyOf", path: "", vehicle: "forced-tool" },
      { kind: "refused-keyword", mode: "strict-compatible", keyword: "anyOf", path: "", vehicle: "offered-tool" },
    ],
  });
  expect(union.ok ? [] : union.violations.map(describeWireSchemaViolation)).toContain("anyOf at the root is not expressible under strict-compatible");

  const array = planStructuredFor(route.connection, { ...toolOnly, formats: [ARRAY_ROOT] });
  expect(array).toEqual({
    ok: false,
    violations: [
      { kind: "root-not-object", mode: "strict-compatible", path: "", vehicle: "forced-tool" },
      { kind: "root-not-object", mode: "strict-compatible", path: "", vehicle: "offered-tool" },
    ],
  });

  // Positive control: an object root rides the same tool vehicle.
  expect(planStructuredFor(route.connection, { ...toolOnly, formats: [ANSWER_FORMAT] })).toMatchObject({
    ok: true,
    responseFormat: { vehicle: "forced-tool" },
  });
});

const TWO_GROUPS: ExtractionRefs = {
  actorRefs: ["player", "Mira"],
  trackerWriteGroups: [
    { targetRefs: ["player"], deltaKeys: ["grit"], setKeys: [] },
    { targetRefs: ["Mira"], deltaKeys: [], setKeys: ["mood"] },
  ],
  gameTrackerKeys: { deltaKeys: [], setKeys: [] },
  conditionNames: [],
  establishScene: { location: false, timeOfDay: false, presentCast: false },
};

test("the extraction schema of a game with two write groups plans on the agent-sdk route, whose grammar refuses oneOf", async () => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-5-5", capability: STRUCTURED_CAPABILITY });
  const schema = constrainExtractionSchema(projectJsonSchema(rpgExtractionSchema), TWO_GROUPS);
  expect(schema).toMatchObject({ properties: { party: { items: { anyOf: [{}, {}] } } } });
  expect(planStructuredFor(route.connection, { formats: [{ name: "extraction", schema }] })).toMatchObject({ ok: true, mode: "anthropic-format" });
  // Positive control: the same route still refuses a `oneOf` by name, so the plan above passed on the schema, not a lax mode.
  const oneOf = { name: "extraction", schema: projectJsonSchema(z.strictObject({ answer: z.string().meta({ oneOf: [{ minLength: 1 }, { maxLength: 0 }] }) })) };
  expect(planStructuredFor(route.connection, { formats: [oneOf] })).toMatchObject({ ok: false, violations: [{ kind: "refused-keyword", keyword: "oneOf" }] });
});
