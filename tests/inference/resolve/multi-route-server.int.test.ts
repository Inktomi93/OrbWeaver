// @subject packages/inference/src/resolve/coherence.ts
// One added server, one credential: a vLLM-shaped box that answers chat-completions, responses and the Anthropic
// format on the same base URL. A connection's pin selects the route that speaks it; `auto` takes the first route in
// row order (4641 replaces that policy). The server-level block is one copy on the row and folds into every route.

import type { CapabilityExplanation, ConnectionView, ProviderDef } from "@orb/contracts/inference";
import { coherentApis, providerDefSchema, providerIdSchema } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { createServerHarness } from "../roles/runtime.fixtures.ts";

const SERVER = "acme-triple";
const BASE_URL = "http://8.8.8.8:9999/v1";
const MODEL = "acme/model";
const KEY = "triple-route-live-key";
const TIMEOUT_MS = 30_000;

/** The box: a model list on every read; the turn path is never dialed by a resolve. */
const server: typeof fetch = (input, init) => {
  const { pathname } = new URL(new Request(input, init).url);
  return Promise.resolve(
    pathname.endsWith("/models") ? Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] }) : new Response("not found", { status: 404 }),
  );
};

const TRIPLE: ProviderDef = providerDefSchema.parse({
  id: SERVER,
  label: "Acme triple",
  auth: "apiKey",
  baseUrl: BASE_URL,
  catalog: "url",
  metered: false,
  features: { requestTimeoutMs: TIMEOUT_MS },
  routes: [
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"], features: { strictJson: "default-on", tokenizeApi: "vllm" } },
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"], features: { responsesReasoningStream: "text" } },
    { wire: "anthropic-messages", apis: ["anthropic-messages"], features: { structuredMode: "anthropic-format" } },
  ],
});

test("one server, one credential: each pin selects the route that speaks it and auto takes the first", async () => {
  await using root = await createServerHarness({ startJobs: false, providerFetch: server, secretBoxKey: SECRET_BOX_TEST_KEY });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({ provider: TRIPLE });
  const credential = await caller.credentials.add({ provider: SERVER, key: KEY });
  const principal = await root.principalFor(root.ownerId);
  const connect = async (api: "auto" | "chat-completions" | "responses" | "anthropic-messages"): Promise<ConnectionView> =>
    await caller.connection.create({
      providerId: providerIdSchema.parse(SERVER),
      credentialId: credential.id,
      baseUrl: null,
      model: MODEL,
      api,
    });
  const resolveOn = async (connectionId: UserConnectionId): Promise<Resolved> =>
    (
      await root.app.runtime.resolve({
        reach: "full",
        principal,
        task: "chat",
        connectionId,
        signal: new AbortController().signal,
      })
    ).resolved;

  // The picker offers every route's apis, in row order, once each.
  expect(coherentApis(TRIPLE)).toEqual(["chat-completions", "responses", "anthropic-messages"]);

  const auto = await resolveOn((await connect("auto")).id);
  expect({ wire: auto.wire, api: auto.api, dialect: auto.dialect }).toEqual({ wire: "openai-compat", api: "chat-completions", dialect: "openai-compatible" });
  expect(auto.features.strictJson).toBe("default-on");

  const responses = await resolveOn((await connect("responses")).id);
  expect({ wire: responses.wire, api: responses.api, dialect: responses.dialect }).toEqual({
    wire: "openai-compat",
    api: "responses",
    dialect: "openai-compatible",
  });
  expect(responses.features.responsesReasoningStream).toBe("text");
  // The row's one server-level block folds into every route's resolve.
  expect(responses.features.requestTimeoutMs).toBe(TIMEOUT_MS);

  // The count's mechanism is the ROUTE's: the chat arm answers a tokenize endpoint, the responses arm does not, so the
  // fit measures on one and falls to the advisory floor on the other. Same server, same key, two answers.
  const explainOn = async (connectionId: UserConnectionId): Promise<CapabilityExplanation> =>
    await root.services.connection.explain({ principal, connectionId, task: "chat", signal: new AbortController().signal });
  expect((await explainOn((await connect("chat-completions")).id)).countMechanism).toBe("endpoint");
  expect((await explainOn((await connect("responses")).id)).countMechanism).toBe("quad-chars");

  const anthropic = await resolveOn((await connect("anthropic-messages")).id);
  expect({ wire: anthropic.wire, api: anthropic.api }).toEqual({ wire: "anthropic-messages", api: "anthropic-messages" });
  expect(anthropic.features.structuredMode).toBe("anthropic-format");
  expect(anthropic.features.requestTimeoutMs).toBe(TIMEOUT_MS);
});
