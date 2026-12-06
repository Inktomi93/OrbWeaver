// @subject packages/contracts/src/inference/wire-subset.ts
// The Anthropic grammar refuses `not` and an `anyOf` that shares its node with `type`, `properties` or
// `additionalProperties`; the structured plan names either before the request instead of meeting the vendor's 400.
import { planStructuredFor } from "@orb/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import { planRoute } from "./plan.fixtures.ts";

// A schema metadata key rides into the projected JSON Schema beside the node's own keys.
const SCHEMAS = {
  not: projectJsonSchema(z.strictObject({ answer: z.string().meta({ not: { const: "no" } }) })),
  anyOfBesideType: projectJsonSchema(z.strictObject({ answer: z.string() }).meta({ anyOf: [{ required: ["answer"] }] })),
  // Control: a union that is its node's only keyword is the subset's own spelling of a union field.
  anyOfAlone: projectJsonSchema(z.strictObject({ answer: z.union([z.string(), z.number()]) })),
};

test("a schema with `not`, or `anyOf` beside the object's own keys, is refused before the request", async () => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, {
    providerId: "anthropic",
    model: "claude-haiku-5-5",
    capability: { output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text"] } },
  });
  expect(SCHEMAS.not).toMatchObject({ properties: { answer: { not: { const: "no" } } } });
  expect(SCHEMAS.anyOfBesideType).toMatchObject({ type: "object", anyOf: [{ required: ["answer"] }] });
  const planned = Object.fromEntries(
    Object.entries(SCHEMAS).map(([name, schema]) => [name, planStructuredFor(route.connection, { formats: [{ name: "answer", schema }] }).ok]),
  );
  expect(planned).toEqual({ not: false, anyOfBesideType: false, anyOfAlone: true });
});
