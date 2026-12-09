// @subject packages/inference/src/backends/openai-compat/diagnostics.ts
// The credit read and the key check are server facts: a row states the path its credits and its key check read from the
// base URL's origin, and the wire reads the row, never the provider. Two servers on the openai-compat wire state
// different paths, and a third states none.
import { CUSTOM_OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_ENDPOINT, wireConnection } from "../../roles/runtime.fixtures.ts";

const CREDITS = { data: { ["total_credits"]: 25, ["total_usage"]: 4 } };

/** A provider that answers every GET with the credit body and records each URL it was asked. */
function creditServer(): { readonly urls: string[]; readonly providerFetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response> } {
  const urls: string[] = [];
  return {
    urls,
    providerFetch: (input, init): Promise<Response> => {
      urls.push(new Request(input, init).url);
      return Promise.resolve(Response.json(CREDITS));
    },
  };
}

test("each server's credit read and key check go to the path its row states, and a row that states none has no credit read", async () => {
  const server = creditServer();
  await using root = await createRuntimeRoot({ providerFetch: server.providerFetch });
  const { diagnostics } = root.app.runtime;
  const signal = new AbortController().signal;

  const router = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "vendor/chat-model" });
  expect(await diagnostics.accountCredits({ connection: router, signal })).toEqual({ total: 25, used: 4 });
  await diagnostics.probe({ connection: router, signal });
  expect(server.urls).toEqual(["https://openrouter.ai/api/v1/credits", "https://openrouter.ai/api/v1/credits"]);

  // A second server on the same wire states its own credit path, under its own origin.
  server.urls.length = 0;
  const billed = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "local-model",
    declaredFeatures: { creditsPath: "/billing/credits", creditsReply: "openrouter" },
  });
  expect(await diagnostics.accountCredits({ connection: billed, signal })).toEqual({ total: 25, used: 4 });
  expect(server.urls).toEqual([`${new URL(RUNTIME_ENDPOINT).origin}/billing/credits`]);

  // A path whose reply shape is not stated is no credit read either: the body would be read as another server's.
  server.urls.length = 0;
  const unshaped = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "local-model",
    declaredFeatures: { creditsPath: "/billing/credits" },
  });
  await expect(diagnostics.accountCredits({ connection: unshaped, signal })).rejects.toMatchObject({ kind: "invalid" });
  expect(server.urls).toEqual([]);

  // A server that states no credit read is refused before any dial, and its key check reads its models list.
  server.urls.length = 0;
  const plain = await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "local-model" });
  await expect(diagnostics.accountCredits({ connection: plain, signal })).rejects.toMatchObject({ kind: "invalid" });
  expect(server.urls).toEqual([]);
  await diagnostics.probe({ connection: plain, signal });
  expect(server.urls).toEqual([`${RUNTIME_ENDPOINT}/models`]);
});
