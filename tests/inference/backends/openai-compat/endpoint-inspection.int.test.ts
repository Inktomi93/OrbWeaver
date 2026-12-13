// "Send a test request" rides the route and the body shaper a chat turn uses, so a green test means chat works. Its
// inspection shows no declared credential, even from an endpoint that echoes the request back.
// @subject packages/inference/src/backends/openai-compat/diagnostics.ts

import { CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID, OUTPUT_CAP_FIELD } from "@orb/contracts/inference";
import { toError } from "@orb/kit/error-message";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, observeRuntimeTimers, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const OLLAMA_WINDOW = 8192;
const OLLAMA_BASE = "http://127.0.0.1:11434/v1";
const OLLAMA_REPLY = { model: "qwen3.8:27b", message: { role: "assistant", content: "p" }, done: true, ["done_reason"]: "length" };
const HELLO = [{ role: "user" as const, content: [{ type: "text" as const, text: "Say hello." }] }];

function bodyOf(inspectedBody: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(inspectedBody);
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("the inspector showed a body that is not an object");
  }
  return Object.fromEntries(Object.entries(parsed));
}

test("an Ollama row's test request takes the native route its chat turn takes, with the same native shaping", async () => {
  const recorded: RecordedRequest[] = [];
  const native: typeof fetch = async (input, init) => {
    const request = await recordRequest(input, init);
    recorded.push(request);
    // Ollama answers a streamed request with NDJSON lines and a `stream: false` request with one JSON object.
    return request.body["stream"] === false
      ? Response.json(OLLAMA_REPLY)
      : new Response(`${JSON.stringify(OLLAMA_REPLY)}\n`, { headers: { "content-type": "application/x-ndjson" } });
  };
  await using root = await createRuntimeRoot({ providerFetch: native });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "ollama",
    model: "qwen3.8:27b",
    baseUrl: OLLAMA_BASE,
    capability: generationCapability({ reasoning: { mode: "none", enabled: false }, context: { window: OLLAMA_WINDOW } }),
  });

  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: { temperature: 0.8 },
    systemPrompt: { static: "", dynamic: "" },
    history: HELLO,
  });
  const inspection = await root.app.runtime.diagnostics.inspect({ signal: new AbortController().signal, connection });

  const [chat, inspected] = recorded;
  expect(chat?.url).toBe("http://127.0.0.1:11434/api/chat");
  expect(inspected?.url).toBe(chat?.url);
  expect(inspection.request.url).toBe(chat?.url);
  expect(inspected?.body["options"]).toMatchObject({ ["num_ctx"]: OLLAMA_WINDOW, ["num_predict"]: 16 });
  expect(chat?.body["options"]).toMatchObject({ ["num_ctx"]: OLLAMA_WINDOW });
  expect(present(inspected).body).not.toHaveProperty("max_tokens");
  expect(inspection).toMatchObject({ ok: true });
});

test("a Custom row's test request takes /chat/completions with the row's own body, as its chat turn does", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}), 2);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "m",
    capability: generationCapability({ reasoning: { mode: "none", enabled: false } }),
    extras: { ["mirostat_tau"]: 5 },
    declaredFeatures: { outputCapField: OUTPUT_CAP_FIELD.maxCompletionTokens },
  });

  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: { maxOutputTokens: 64 },
    systemPrompt: { static: "", dynamic: "" },
    history: HELLO,
  });
  const inspection = await root.app.runtime.diagnostics.inspect({ signal: new AbortController().signal, connection });

  const [chat, inspected] = recorded;
  expect(chat?.url).toMatch(/\/v1\/chat\/completions$/u);
  expect(inspected?.url).toBe(chat?.url);
  expect(chat?.body["mirostat_tau"]).toBe(5);
  expect(inspected?.body["mirostat_tau"]).toBe(5);
  expect(inspected?.body["max_completion_tokens"]).toBe(16);
  expect(present(inspected).body).not.toHaveProperty("max_tokens");
  expect(bodyOf(inspection.request.body)).toEqual(inspected?.body);
  expect(inspection.ok).toBe(true);
});

/** What an OpenAI reasoning model spends thinking before its first visible token, at any effort but `none`. */
const REASONING_SPEND = 64;
/** The tokens OpenAI's current models spend before the first visible one even with reasoning off: a cap of 1 at effort
 *  `none` answers 400 live, while a cap of 4 returns text with a `length` finish. */
const HIDDEN_SPEND = 3;
const OPENAI_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/** OpenAI's answer to a cap that leaves no room for a visible token: a 400, not a `length` finish
 *  (`docs/law/openai-api-surface.md`, the `max_completion_tokens` row). */
function noVisibleRoom(body: Record<string, unknown>): { readonly error?: string; readonly status?: number } {
  const cap = body["max_completion_tokens"];
  const spent = HIDDEN_SPEND + (body["reasoning_effort"] === "none" ? 0 : REASONING_SPEND);
  return typeof cap === "number" && cap <= spent
    ? { error: "Could not finish the message because max_tokens or model output limit was reached.", status: 400 }
    : {};
}

test.for([
  { model: "a model that can turn reasoning off", mandatory: false, effort: "none" },
  { model: "a model whose reasoning is mandatory", mandatory: true, effort: "low" },
])("the test request on $model finishes where a 1-token cap would leave no visible token", async ({ mandatory, effort }) => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, noVisibleRoom);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENAI_PROVIDER_ID,
    model: "gpt-6-luna",
    capability: generationCapability({
      reasoning: { mode: "effort", enabled: true, effortLevels: [...OPENAI_EFFORTS], defaultEffort: "medium", ...(mandatory ? { mandatory } : {}) },
    }),
  });

  const inspection = await root.app.runtime.diagnostics.inspect({ signal: new AbortController().signal, connection });

  const [inspected] = recorded;
  expect({ ok: inspection.ok, effort: inspected?.body["reasoning_effort"] }).toEqual({ ok: true, effort });
  expect(inspected?.body["max_completion_tokens"]).toBeGreaterThan(HIDDEN_SPEND);
});

test("a 2xx reply the chat path cannot read is not ok, shows the reply and says why", async () => {
  const unreadable: typeof fetch = () => Promise.resolve(new Response("not json at all", { status: 200, headers: { "content-type": "application/json" } }));
  await using root = await createRuntimeRoot({ providerFetch: unreadable });
  const connection = await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "m", capability: generationCapability() });

  const inspection = await root.app.runtime.diagnostics.inspect({ signal: new AbortController().signal, connection });

  expect(inspection.ok).toBe(false);
  expect(inspection.response).toMatchObject({ status: 200, bodyPreview: "not json at all" });
  expect(inspection.error).toMatch(/invalid json/iu);
});

// An endpoint that echoes the request it received, headers and body, in its reply, as a debug proxy or httpbin does. The
// echo rides both the reply body and the error's own words.
function echoingEndpoint(status: number): typeof fetch {
  return async (input, init) => {
    const request = await recordRequest(input, init);
    return Response.json({ error: { message: `echo ${JSON.stringify(request.headers)}` }, echoed: request }, { status });
  };
}

const DECLARED_SECRET = "hdr-secret-value-987654321";
// A 400's words become the inspection's error; a 200 the chat path cannot read is refused in the SDK's own words.
const ECHO_STATUSES = [
  { status: 200, errorEchoes: false },
  { status: 400, errorEchoes: true },
];
// Each credential header a user may declare on a Custom row. Two rows are controls the scrub always held: `X-Api-Key`,
// which the name rule masked, and the connection's own key under a name with no hint. The unhinted name also carries a
// declared value long enough to be a key.
const DECLARED_CREDENTIALS = [
  { header: "X-Api-Key", value: DECLARED_SECRET, key: undefined },
  { header: "X-Auth-Key", value: DECLARED_SECRET, key: undefined },
  { header: "Ocp-Apim-Subscription-Key", value: DECLARED_SECRET, key: undefined },
  { header: "X-Custom-Auth", value: DECLARED_SECRET, key: undefined },
  { header: "X-Upstream-Route", value: DECLARED_SECRET, key: undefined },
  { header: "X-Upstream-Route", value: RUNTIME_KEY, key: RUNTIME_KEY },
];
const ECHO_CASES = DECLARED_CREDENTIALS.flatMap((credential) => ECHO_STATUSES.map((echo) => ({ ...credential, ...echo })));

test.for(ECHO_CASES)(
  "a $header credential never shows in the inspection of an endpoint that echoes it (HTTP $status)",
  async ({ header, value, key, status, errorEchoes }) => {
    await using root = await createRuntimeRoot({ providerFetch: echoingEndpoint(status) });
    const connection = await wireConnection(root, {
      task: "chat",
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      model: "m",
      capability: generationCapability(),
      transport: { headers: { [header]: value } },
      ...(key === undefined ? {} : { key }),
    });

    const inspection = await root.app.runtime.diagnostics.inspect({ signal: new AbortController().signal, connection });

    // The echo reached every surface the inspection shows: the sent header, the reply body and, on a 400, the error's words.
    const name = header.toLowerCase();
    expect(Object.keys(inspection.request.headers)).toContain(name);
    expect(inspection.response?.bodyPreview).toContain(name);
    expect(inspection.error?.includes(`"${name}"`)).toBe(errorEchoes);
    expect(JSON.stringify(inspection)).not.toContain(value);
  },
);

test("a short value under an ordinary header name is not credential material, so the inspection shows it as sent", async () => {
  await using root = await createRuntimeRoot({ providerFetch: echoingEndpoint(200) });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "m",
    capability: generationCapability(),
    transport: { headers: { ["X-Debug"]: "1" } },
  });

  const inspection = await root.app.runtime.diagnostics.inspect({ signal: new AbortController().signal, connection });

  expect(inspection.request.headers["x-debug"]).toBe("1");
  expect(inspection.response?.bodyPreview).toContain('"x-debug":"1"');
});

test("a short value under a name that hints at a credential is masked in the header map, and no other word of the inspection changes", async () => {
  await using root = await createRuntimeRoot({ providerFetch: echoingEndpoint(400) });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "m",
    capability: generationCapability(),
    transport: { headers: { ["X-Cache-Key"]: "on" } },
  });

  const inspection = await root.app.runtime.diagnostics.inspect({ signal: new AbortController().signal, connection });

  expect(inspection.request.headers["x-cache-key"]).not.toBe("on");
  expect(inspection.request.headers["content-type"]).toBe("application/json");
  expect(inspection.request.url).toMatch(/\/v1\/chat\/completions$/u);
  expect(inspection.response?.bodyPreview).toContain('"content-type":"application/json"');
  expect(inspection.error).toContain('"content-type":"application/json"');
});

test("a hung endpoint fails the test request at the row's request timeout, as it would fail a chat turn", async () => {
  const idleMs = 50;
  const timer = observeRuntimeTimers();
  const hung: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(toError(init.signal?.reason)));
    });
  await using root = await createRuntimeRoot({ providerFetch: hung, timers: timer.timers });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "m",
    capability: generationCapability(),
    declaredFeatures: { requestTimeoutMs: idleMs },
  });
  const cancel = new AbortController();
  const outcome = root.app.runtime.diagnostics.inspect({ connection, signal: cancel.signal });
  await using _cleanup = {
    async [Symbol.asyncDispose](): Promise<void> {
      cancel.abort();
      await outcome.catch(() => undefined);
    },
  };

  const idle = await timer.next((window) => window.ms === idleMs, cancel.signal);
  idle.fire();
  const inspection = await outcome;

  expect(inspection.ok).toBe(false);
  expect(inspection.error).toContain(`${idleMs} ms`);
});
