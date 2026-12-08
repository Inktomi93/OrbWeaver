// A row that holds no key sends no key line on any openai-compat factory. The OpenRouter factory reads the process's
// OPENROUTER_API_KEY when it is given no key, and the openai factory writes an empty `Bearer` line, so each is given an
// empty key and the fetch drops the empty line. A key the row holds, and an auth header the connection configures, go
// out as they are.
// @subject packages/inference/src/backends/openai-compat/model.ts
// @subject packages/inference/src/backends/http/fetch-json.ts

import type { Dialect } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerDefSchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiResponsesServer, openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_KEY, runtimeConnection, wireConnection } from "../../roles/runtime.fixtures.ts";

// The header a bearer key rides on, as HTTP names it; the recorder lowercases header names.
const BEARER_HEADER = "authorization";
// The user's own base URL: a host key sent there leaves the deployment.
const USER_BASE = "http://93.184.215.14:9999/v1";
const CHAT_PATH = "/v1/chat/completions";
const OWN_AUTH = "Bearer gateway-own";
const MODEL = "own-model";
const ASK: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Say hello." }] };

/** An admin endpoint row whose one chat route speaks `dialect`. */
const endpointRow = (dialect: Dialect): ReturnType<typeof providerDefSchema.parse> =>
  providerDefSchema.parse({
    id: `acme-${dialect}`,
    label: `Acme ${dialect}`,
    auth: "endpoint",
    catalog: "url",
    metered: false,
    routes: [{ wire: "openai-compat", dialect, apis: ["chat-completions"] }],
  });

/** One chat turn's request on an endpoint row of `dialect`, with the key and headers the connection holds. */
async function sentOnEndpoint(
  dialect: Dialect,
  held: { readonly key?: string; readonly headers?: Readonly<Record<string, string>> } = {},
): Promise<RecordedRequest> {
  const recorded: RecordedRequest[] = [];
  // The resolve lists the server's models before the turn, so the plan answers two requests.
  using server = openAiServer(recorded, () => ({}), 2);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const row = endpointRow(dialect);
  await root.services.connection.createAdminProvider({ principal: await root.principalFor(root.ownerId), provider: row });
  const connection = await runtimeConnection(root, "chat", {
    providerId: row.id,
    model: MODEL,
    baseUrl: USER_BASE,
    label: row.label,
    api: "chat-completions",
    ...(held.key === undefined ? {} : { key: held.key }),
    ...(held.headers === undefined ? {} : { transport: { headers: held.headers } }),
  });
  return await turnRequest(root, connection, recorded);
}

async function turnRequest(
  root: Awaited<ReturnType<typeof createRuntimeRoot>>,
  connection: Awaited<ReturnType<typeof runtimeConnection<"chat">>>,
  recorded: readonly RecordedRequest[],
): Promise<RecordedRequest> {
  // What the resolve read before the turn (a models list) is no part of it.
  const before = recorded.length;
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are terse.", dynamic: "" },
    history: [ASK],
  });
  const [sent, ...more] = recorded.slice(before);
  if (sent === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  // Every request of the turn carries the same headers as its first.
  expect(more.map((request) => request.headers[BEARER_HEADER])).toEqual(more.map(() => sent.headers[BEARER_HEADER]));
  return sent;
}

test("a keyless OpenRouter-dialect endpoint row sends no key line to the user's base URL, and a keyed one sends its key", async () => {
  const keyless = await sentOnEndpoint(OPENROUTER_PROVIDER_ID);
  expect(keyless.url).toBe(`${new URL(USER_BASE).origin}${CHAT_PATH}`);
  expect(keyless.headers[BEARER_HEADER]).toBeUndefined();
  expect((await sentOnEndpoint(OPENROUTER_PROVIDER_ID, { key: RUNTIME_KEY })).headers[BEARER_HEADER]).toBe(`Bearer ${RUNTIME_KEY}`);
});

test("a keyless openai-dialect row sends no empty Bearer line on chat or on Responses", async () => {
  expect((await sentOnEndpoint(OPENAI_PROVIDER_ID)).headers[BEARER_HEADER]).toBeUndefined();
  const recorded: RecordedRequest[] = [];
  using responses = openAiResponsesServer(recorded, () => ({ kind: "text", text: "ok" }));
  await using root = await createRuntimeRoot({ providerFetch: responses.execute });
  const connection = await wireConnection(root, { task: "chat", providerId: VLLM_PROVIDER_ID, model: MODEL, api: "responses", baseUrl: USER_BASE });
  expect((await turnRequest(root, connection, recorded)).headers[BEARER_HEADER]).toBeUndefined();
  // The control: a keyed Responses connection on the same server and route sends its key.
  const keyed = await wireConnection(root, {
    task: "chat",
    providerId: VLLM_PROVIDER_ID,
    model: MODEL,
    api: "responses",
    baseUrl: USER_BASE,
    key: RUNTIME_KEY,
  });
  expect((await turnRequest(root, keyed, recorded)).headers[BEARER_HEADER]).toBe(`Bearer ${RUNTIME_KEY}`);
});

test("an auth header the keyless connection configures goes out as configured", async () => {
  expect((await sentOnEndpoint(OPENAI_PROVIDER_ID, { headers: { [BEARER_HEADER]: OWN_AUTH } })).headers[BEARER_HEADER]).toBe(OWN_AUTH);
});
