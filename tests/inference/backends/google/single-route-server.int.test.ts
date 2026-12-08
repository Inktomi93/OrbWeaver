// @subject packages/inference/src/backends/google/chat.ts
// @subject packages/inference/src/backends/google/model.ts
// A Gemini server row an admin adds with the native route alone offers one route, so no selector composes its turn
// first and the Google wire decides. A turn the model cannot carry is refused as uncomposable before any request leaves,
// and a keyless row is refused by name instead of reaching Google with no key. Entry: the admin provider door, then the
// executor's chat turn, the server scripted.
import type { ProviderDef } from "@orb/contracts/inference";
import { providerDefSchema } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { textPart } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const RELAY_URL = "http://127.0.0.1:8703/v1beta";
const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "F G H" }] }, finishReason: "STOP" }] };
const ASKED: readonly ChatHistoryMessage[] = [{ role: "user", content: [textPart("Write the alphabet.")] }];
// A model-turn tail asks for a continue, which the curated Gemini 4 rows refuse and Gemini 3.1 Flash-Lite takes.
const CONTINUED: readonly ChatHistoryMessage[] = [...ASKED, { role: "assistant", content: [textPart("A B C D E")] }];

/** A Gemini relay with the native route only, as an admin states it. */
function relayRow(auth: "apiKey" | "endpoint"): ProviderDef {
  return providerDefSchema.parse({
    id: `gemini-relay-${auth.toLowerCase()}`,
    label: "Gemini relay",
    auth,
    ...(auth === "apiKey" ? { baseUrl: RELAY_URL } : {}),
    catalog: "url",
    metered: true,
    routes: [{ wire: "google-generative-ai", apis: ["google-generative-ai"] }],
  });
}

async function addRow(root: ServerTestHarness, auth: "apiKey" | "endpoint"): Promise<ProviderDef> {
  const row = relayRow(auth);
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: row });
  return row;
}

function relayHost(sent: string[]): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Promise.resolve(Response.json({ models: [] }));
    }
    sent.push(request.url);
    return Promise.resolve(new Response(`data: ${JSON.stringify(TEXT_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } }));
  };
}

async function turnOn(
  root: ServerTestHarness,
  row: ProviderDef,
  asked: { readonly model: string; readonly history: readonly ChatHistoryMessage[]; readonly key?: string },
): Promise<Awaited<ReturnType<typeof settledProviderError>>> {
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: row.id,
    model: asked.model,
    ...(asked.key === undefined ? {} : { key: asked.key }),
  });
  return await settledProviderError(() =>
    root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: {},
      systemPrompt: { static: "Continue the sequence.", dynamic: "" },
      history: asked.history,
    }),
  );
}

test("a continue the model cannot take is refused as uncomposable before the send, and one it takes is sent", async () => {
  const sent: string[] = [];
  await using root = await createRuntimeRoot({ providerFetch: relayHost(sent) });
  const row = await addRow(root, "apiKey");
  const refused = await turnOn(root, row, { model: "gemini-4-hydrogen", history: CONTINUED, key: RUNTIME_KEY });
  expect(refused.error).toMatchObject({ kind: "uncomposable", retryable: false, model: "gemini-4-hydrogen" });
  expect(sent).toEqual([]);
  const carried = await turnOn(root, row, { model: "gemini-3.1-flash-lite", history: CONTINUED, key: RUNTIME_KEY });
  expect(carried.error).toBeNull();
  expect(sent).toHaveLength(1);
});

test("a keyless row is refused by name before the send, and the same row with a key is sent", async () => {
  const sent: string[] = [];
  await using root = await createRuntimeRoot({ providerFetch: relayHost(sent) });
  const row = await addRow(root, "endpoint");
  const keyless = await turnOn(root, row, { model: "gemini-3.8-flash", history: ASKED });
  expect(keyless.error).toMatchObject({ kind: "invalid", retryable: false, message: "Google connection requires an API key" });
  expect(sent).toEqual([]);
  const keyed = await turnOn(root, row, { model: "gemini-3.8-flash", history: ASKED, key: RUNTIME_KEY });
  expect(keyed.error).toBeNull();
});
