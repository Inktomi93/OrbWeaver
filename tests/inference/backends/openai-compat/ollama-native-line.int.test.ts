// @subject packages/inference/src/backends/openai-compat/ollama-native.ts
// Ollama's native chat route streams one JSON object per line. A line that is not JSON is a destination that already
// answered, so asking again receives the same bytes: the turn refuses as `invalid` and is never retried, where a
// transient cut would be a retryable `server`.
import { setImmediate } from "node:timers/promises";
import type { SummarizeResult } from "@orb/contracts/providers";
import { makeGenerationCapability } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot } from "../../roles/runtime.fixtures.ts";

const MODEL = "qwen2.5:0.5b";
const REPLY = "A real native answer.";
const VALID_LINE = `${JSON.stringify({ model: MODEL, message: { role: "assistant", content: REPLY }, done: true })}\n`;
const NOT_JSON_LINE = "<html>bad gateway</html>\n";
const MAX_SETTLE_TURNS = 20;
const SETTLE_STEP_MS = 1000;

/** The turn through Ollama's native route; `asked.chat` counts the requests that reached `/api/chat`, so a retry shows. */
async function nativeSummary(body: string, asked: { chat: number }): Promise<SummarizeResult> {
  await using root = await createRuntimeRoot({
    providerFetch: (input): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/api/chat") {
        asked.chat += 1;
        return Promise.resolve(new Response(body, { headers: { "content-type": "application/x-ndjson" } }));
      }
      if (url.pathname.endsWith("/models")) {
        return Promise.resolve(Response.json({ data: [{ id: MODEL }] }));
      }
      if (url.pathname === "/api/show") {
        return Promise.resolve(Response.json({ ["model_info"]: {}, capabilities: ["completion"] }));
      }
      if (url.pathname === "/api/ps") {
        return Promise.resolve(Response.json({ models: [] }));
      }
      if (url.pathname === "/api/version") {
        return Promise.resolve(Response.json({ version: "0.12.0" }));
      }
      return Promise.reject(new Error(`unscripted native request: ${url.pathname}`));
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: "ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    credentialId: null,
    model: MODEL,
    allowBackground: true,
    declared: { kind: "generation", generation: makeGenerationCapability({ context: { window: 8192 } }) },
  });
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: row.id });
  const clients = await root.roleClientsFor(principal.userId);
  const work = clients.summarize([{ systemPrompt: "Be terse.", userPrompt: "Answer." }], { signal: new AbortController().signal });
  const state = { settled: false };
  const settle = (): void => {
    state.settled = true;
  };
  void work.then(settle, settle);
  // A retried turn waits out its backoff on the injected timers, so advance them until the turn settles.
  for (let turn = 0; !state.settled && turn < MAX_SETTLE_TURNS; turn += 1) {
    await setImmediate();
    root.timers.advance(SETTLE_STEP_MS);
  }
  return await work;
}

test("a native line that is not JSON refuses as invalid and never retries, where a reply read whole is the control", async () => {
  const valid = { chat: 0 };
  expect(await nativeSummary(VALID_LINE, valid)).toMatchObject({ items: [{ text: REPLY }] });
  expect(valid.chat).toBe(1);
  const refused = { chat: 0 };
  await expect(nativeSummary(NOT_JSON_LINE, refused)).rejects.toMatchObject({
    kind: "invalid",
    retryable: false,
    message: expect.stringContaining("Ollama sent a line that is not JSON"),
  });
  expect(refused.chat).toBe(1);
});
