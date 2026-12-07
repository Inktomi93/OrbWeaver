// A diagnostic read refuses by name when the row cannot say how its server is probed: it speaks two diagnostics
// protocols and states none, it states `none`, or it states a protocol whose route the connection does not offer.
// @subject packages/inference/src/roles/diagnostics.ts

import type { ProviderDef } from "@orb/contracts/inference";
import { providerDefSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "./runtime.fixtures.ts";

// One row, two protocols on its routes (an OpenAI-shaped list and the Messages list), and no stated diagnostics.
const TWO_PROTOCOLS: ProviderDef = providerDefSchema.parse({
  id: "two-protocols",
  label: "Two protocols",
  auth: "apiKey",
  baseUrl: "https://openrouter.ai/api",
  catalog: "url",
  metered: true,
  routes: [
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
    { wire: "anthropic-messages", apis: ["anthropic-messages"] },
  ],
});
// A row that states Messages diagnostics but offers only an OpenAI-shaped route.
const STATES_ABSENT_ROUTE: ProviderDef = providerDefSchema.parse({
  id: "absent-route",
  label: "Absent route",
  auth: "apiKey",
  baseUrl: "https://openrouter.ai/api/v1",
  catalog: "url",
  metered: true,
  features: { diagnostics: "anthropic" },
  routes: [{ wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] }],
});

async function probeRefusal(provider: ProviderDef, declaredFeatures?: { readonly diagnostics: "none" }): Promise<unknown> {
  await using root = await createRuntimeRoot();
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: provider.id,
    model: "any-model",
    ...(declaredFeatures === undefined ? {} : { declaredFeatures }),
  });
  return await root.app.runtime.diagnostics.probe({ connection, signal: new AbortController().signal }).then(
    () => "no refusal",
    (error: unknown) => error,
  );
}

test("a row that speaks two protocols and states none is refused with the protocols it speaks", async () => {
  expect(await probeRefusal(TWO_PROTOCOLS)).toMatchObject({
    kind: "invalid",
    retryable: false,
    message: "probe: the two-protocols server speaks openai and anthropic diagnostics and states none; set its diagnostics feature",
  });
});

test("a server that states no diagnostics is refused, and a stated protocol whose route the connection lacks is refused by that route", async () => {
  expect(await probeRefusal(TWO_PROTOCOLS, { diagnostics: "none" })).toMatchObject({
    kind: "invalid",
    message: "probe: the two-protocols server states no diagnostics",
  });
  expect(await probeRefusal(STATES_ABSENT_ROUTE)).toMatchObject({
    kind: "invalid",
    message: "probe: the absent-route server is probed through its anthropic-messages route, which this connection does not offer",
  });
});
