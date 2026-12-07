// @subject packages/inference/src/roles/diagnostics.ts
// A diagnostic reads the server, not the route a turn takes (`features.diagnostics`). A connection pinned to another api
// is probed the way its server states: OpenRouter pinned to Messages or Responses still reads its credits and checks its
// key on its own paths with its bearer key. Two servers on the Messages wire state different protocols, so the same pin
// dials two different reads.
import type { ChatApi, ProviderId } from "@orb/contracts/inference";
import { builtinProvider, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "./runtime.fixtures.ts";

const CREDITS = { data: { ["total_credits"]: 25, ["total_usage"]: 4 } };
const MODELS = { data: [{ id: "listed-model", type: "model" }], ["has_more"]: false };
const ANTHROPIC = providerIdSchema.parse("anthropic");
const DEEPSEEK = providerIdSchema.parse("deepseek");

/** A server that answers a credit read with credits and every other read with a model list, recording each request. */
function diagnosticServer(): { readonly sent: RecordedRequest[]; readonly providerFetch: typeof fetch } {
  const sent: RecordedRequest[] = [];
  return {
    sent,
    providerFetch: async (input, init): Promise<Response> => {
      const request = await recordRequest(input, init);
      sent.push(request);
      return Response.json(request.url.endsWith("/credits") ? CREDITS : MODELS);
    },
  };
}

async function probeOn(providerId: ProviderId, api: ChatApi, model: string): Promise<readonly RecordedRequest[]> {
  const server = diagnosticServer();
  await using root = await createRuntimeRoot({ providerFetch: server.providerFetch });
  const connection = await wireConnection(root, { task: "chat", providerId, model, api, key: RUNTIME_KEY });
  expect(connection.api).toBe(api);
  await root.app.runtime.diagnostics.probe({ connection, signal: new AbortController().signal });
  return server.sent;
}

// Every chat api the shipped OpenRouter row serves, so a route added there is probed here too.
const OPENROUTER_APIS = builtinProvider(OPENROUTER_PROVIDER_ID)?.routes.flatMap((route) => route.apis) ?? [];

test("the OpenRouter row serves more than one api, so a pin can differ from its diagnostics route", () => {
  expect(OPENROUTER_APIS.length).toBeGreaterThan(1);
});

test.for(OPENROUTER_APIS)("an OpenRouter connection pinned to %s reads its credits and checks its key on the server's own path", async (api) => {
  const server = diagnosticServer();
  await using root = await createRuntimeRoot({ providerFetch: server.providerFetch });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENROUTER_PROVIDER_ID,
    model: "anthropic/claude-opus-5.5",
    api,
    key: RUNTIME_KEY,
  });
  const signal = new AbortController().signal;
  expect(await root.app.runtime.diagnostics.accountCredits({ connection, signal })).toEqual({ total: 25, used: 4 });
  await root.app.runtime.diagnostics.probe({ connection, signal });
  expect(server.sent.map(({ url, headers }) => ({ url, authorization: headers["authorization"] }))).toEqual([
    { url: "https://openrouter.ai/api/v1/credits", authorization: `Bearer ${RUNTIME_KEY}` },
    { url: "https://openrouter.ai/api/v1/credits", authorization: `Bearer ${RUNTIME_KEY}` },
  ]);
});

test("two servers pinned to the Messages wire are probed by the protocol each states", async () => {
  // DeepSeek states the OpenAI-shaped protocol: its bearer models list, at its chat route's base.
  const [deepseek, ...moreDeepseek] = await probeOn(DEEPSEEK, "anthropic-messages", "deepseek-flash");
  expect(moreDeepseek).toEqual([]);
  expect({ url: deepseek?.url, authorization: deepseek?.headers["authorization"] }).toEqual({
    url: "https://api.deepseek.com/v1/models",
    authorization: `Bearer ${RUNTIME_KEY}`,
  });
  // Anthropic states its own: the Messages API's models list, keyed by its own header.
  const [anthropic, ...moreAnthropic] = await probeOn(ANTHROPIC, "anthropic-messages", "claude-opus-5-5");
  expect(moreAnthropic).toEqual([]);
  expect({ path: anthropic === undefined ? undefined : new URL(anthropic.url).pathname, key: anthropic?.headers["x-api-key"] }).toEqual({
    path: "/v1/models",
    key: RUNTIME_KEY,
  });
});
