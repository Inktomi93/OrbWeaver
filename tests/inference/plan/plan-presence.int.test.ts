import { CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { planStructuredFor } from "@orb/inference";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";
import { ANSWER_FORMAT, planRoute } from "./plan.fixtures.ts";

test("real resolved connections plan text-only and native-format turns without inventing or losing selection", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "plan-presence-model",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" },
  });
  const text = planStructuredFor(connection, {});
  expect(text).toMatchObject({ ok: true });
  expect(text).not.toHaveProperty("shape");
  expect(text).not.toHaveProperty("responseFormat");
  const selected = planStructuredFor(connection, {
    formats: [{ name: "answer", schema: projectJsonSchema(z.strictObject({ answer: z.string() })) }],
    tools: [
      {
        type: "function",
        name: "lookup",
        description: "Look up a fact",
        inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
      },
    ],
  });
  expect(selected).toMatchObject({ ok: true, shape: 0, responseFormat: { name: "answer", vehicle: "response-format" }, tools: [{ name: "lookup" }] });
});

test("two servers on the responses api plan one format on the carrier each route states", async () => {
  await using root = await createRuntimeRoot();
  const ask = { formats: [ANSWER_FORMAT] };
  const openai = await planRoute(root, { providerId: OPENAI_PROVIDER_ID, capability: {}, api: "responses" });
  const lmStudio = await planRoute(root, { providerId: "lm-studio", capability: {}, api: "responses" });
  expect([openai.connection.api, lmStudio.connection.api]).toEqual(["responses", "responses"]);
  expect(planStructuredFor(openai.connection, ask)).toMatchObject({ ok: true, responseFormat: { name: "answer", vehicle: "response-format" } });
  // LM Studio's responses route names no schema field, so the same format rides a tool there.
  expect(planStructuredFor(lmStudio.connection, ask)).toMatchObject({ ok: true, responseFormat: { name: "answer", vehicle: "forced-tool" } });
});
