// @subject packages/server/src/domain/rpg/substrate/extraction.ts
// @subject packages/server/src/domain/rpg/substrate/extraction-prompt.ts
// The rpg write surfaces of a game with several write groups fit the planners that carry them: the extraction schema
// plans on the agent-sdk route, whose Anthropic grammar refuses oneOf, and on a guided-decoding route the batched state
// tools all keep strict input, so the engine compiles the per-group pinning into its grammar.
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ExtractionRefs } from "@orb/contracts/rpg";
import { rpgExtractionSchema, rpgGameConfigSchema } from "@orb/contracts/rpg";
import { planStructuredFor } from "@orb/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { constrainExtractionSchema } from "#server/domain/rpg/substrate/extraction.ts";
import { buildToolRoundWireTools } from "#server/domain/rpg/substrate/extraction-prompt.ts";
import { planRoute } from "../../../../inference/plan/plan.fixtures.ts";
import { createRuntimeRoot } from "../../../../inference/roles/runtime.fixtures.ts";

const STRUCTURED_CAPABILITY = { output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema" as const], modalities: ["text" as const] } };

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

test("on a guided-decoding route the two-group state tools all go out strict with no downgrade, update_party as the batch", async () => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: STRUCTURED_CAPABILITY });
  const tools = buildToolRoundWireTools(TWO_GROUPS, rpgGameConfigSchema.parse({}), {});
  const plan = planStructuredFor(route.connection, { tools, toolChoice: { type: "required" } });
  expect(plan).toMatchObject({ ok: true, mode: "guided-decoding", downgrades: [] });
  const planned = plan.ok ? (plan.tools ?? []) : [];
  expect(planned.map((tool) => [tool.name, tool.strict])).toEqual(tools.map((tool) => [tool.name, true]));
  expect(planned.find((tool) => tool.name === "update_party")?.inputSchema).toMatchObject({
    type: "object",
    properties: { party: { items: { anyOf: [{ properties: { targetRef: { enum: ["player"] } } }, { properties: { targetRef: { enum: ["Mira"] } } }] } } },
  });
});
