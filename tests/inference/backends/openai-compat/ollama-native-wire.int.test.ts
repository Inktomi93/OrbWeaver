// @subject packages/inference/src/backends/openai-compat/ollama-native.ts
// A chat turn on an Ollama row goes out on Ollama's native route (`/api/chat`) and comes back read as an OpenAI chat
// turn. Request: the history is rewritten to Ollama's message shape (string content, base64 `images`, object tool
// arguments, replayed thinking, a tool result named by the call it answers), the output cap and samplers move into
// `options` beside the window and the row's batch size, the row's `keep_alive` rides, reasoning off is `think: false`,
// and the OpenAI-only keys have no place. A remote image URL is refused before any send, since the route takes inline
// bytes only. Reply: a call with no id is numbered, a turn that called a tool finishes as one, the cached-prompt count is
// kept, a stream the connection drops is a final failure that keeps its status, and the server's own error line is what
// the turn fails with. Entry: `runChatTurn` on the `ollama` row, the
// server scripted at `/api/chat`.
import { toolCallIdSchema } from "@orb/contracts/chat";
import { ANTISLOP_FIELDS, joinRoleText, ROUTE_BODY_KEY } from "@orb/contracts/inference";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatHistoryMessage, ChatResult, ChatTool, SentIntent } from "@orb/inference";
import { mediaPart, ProviderError, reasoningPart, toolCallPart } from "@orb/inference";
import type { JsonObject } from "@orb/kit/json";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, generationCapability, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const MODEL = "qwen3.8:27b";
const OLLAMA_URL = "http://127.0.0.1:11434/v1";
// The window `generationCapability` states, which the native request sends as `num_ctx`.
const CONTEXT_WINDOW = 200_000;
const PNG_BYTES = "aGk=";
const WEATHER: ChatTool = {
  type: "function",
  name: "get_weather",
  description: "Weather for a city.",
  inputSchema: present(toolInputOf({ type: "object", properties: { city: { type: "string" } } })),
};
const ASK: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };

const ndjson = (...lines: readonly object[]): string => lines.map((line) => JSON.stringify(line)).join("\n");
const reply = (message: object): object => ({ model: MODEL, message: { role: "assistant", ...message }, done: false });
const DONE = { model: MODEL, message: { role: "assistant", content: "" }, done: true, ["done_reason"]: "stop" };

/** A 200 whose body sends `first`, then breaks off as a dropped connection does. */
interface Torn {
  readonly tornAfter: string;
}

/** What `/api/chat` answers; `null` for a turn that must never reach it. */
type Scripted = string | { readonly status: number; readonly body: string } | Torn | null;

const NDJSON_HEADERS = { "content-type": "application/x-ndjson" };

function tornBody(first: string): ReadableStream<Uint8Array> {
  let sent = false;
  return new ReadableStream<Uint8Array>({
    pull: (controller): void => {
      if (sent) {
        controller.error(new TypeError("terminated"));
        return;
      }
      sent = true;
      controller.enqueue(new TextEncoder().encode(first));
    },
  });
}

interface Turn {
  readonly history?: readonly ChatHistoryMessage[];
  readonly tools?: readonly ChatTool[];
  readonly params?: SentIntent;
  readonly responseFormat?: ResponseFormat;
  readonly keepAlive?: string;
  readonly numBatch?: number;
  /** Body fields the connection sends on every route of its row. */
  readonly extras?: JsonObject;
  /** The bearer the connection holds; an Ollama row holds none unless a case gives it one. */
  readonly key?: string;
}

/** One chat turn against a server whose `/api/chat` answers `scripted`; `sent` holds each native request it received. */
async function turn(scripted: Scripted, options: Turn = {}): Promise<{ readonly sent: readonly RecordedRequest[]; readonly result: ChatResult }> {
  const sent: RecordedRequest[] = [];
  using plan = finiteReplies("ollama chat", scripted === null ? [] : [scripted]);
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname !== "/api/chat") {
        return Response.json({ data: [{ id: MODEL }] });
      }
      sent.push(await recordRequest(request));
      const answer = plan.take();
      if (typeof answer === "string") {
        return new Response(answer, { headers: NDJSON_HEADERS });
      }
      return "tornAfter" in answer
        ? new Response(tornBody(answer.tornAfter), { headers: NDJSON_HEADERS })
        : new Response(answer.body, { status: answer.status });
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "ollama",
    model: MODEL,
    baseUrl: OLLAMA_URL,
    ...(options.key === undefined ? {} : { key: options.key }),
    ...(options.extras === undefined ? {} : { extras: options.extras }),
    capability: generationCapability(),
    declaredFeatures: {
      ...(options.keepAlive === undefined ? {} : { keepAlive: options.keepAlive }),
      ...(options.numBatch === undefined ? {} : { numBatch: options.numBatch }),
    },
  });
  const result = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: options.params ?? {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: options.history ?? [ASK],
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    ...(options.responseFormat === undefined ? {} : { responseFormat: options.responseFormat }),
  });
  return { sent, result };
}

const bodyOf = (sent: readonly RecordedRequest[]): RecordedRequest["body"] => sent[0]?.body ?? {};

test("the history goes out as Ollama's messages: inline images, object tool arguments, replayed thinking and a tool result named by its call, with the cap, sampler, window, batch and keep-alive in the native places", async () => {
  const { sent } = await turn(ndjson(reply({ content: "ok" }), DONE), {
    history: [
      { role: "user", content: [{ type: "text", text: "What is this?" }, mediaPart({ kind: "image", url: `data:image/png;base64,${PNG_BYTES}` })] },
      {
        role: "assistant",
        content: [
          reasoningPart({ type: "reasoning", text: "I should check." }),
          { type: "text", text: "Checking." },
          toolCallPart({ toolCallId: toolCallIdSchema.parse("call_a"), name: "get_weather", arguments: '{"city":"Paris"}' }),
        ],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: toolCallIdSchema.parse("call_a"), toolName: "get_weather", output: { type: "text", value: "18C" } }],
      },
      ASK,
    ],
    tools: [WEATHER],
    params: { temperature: 0.5, maxOutputTokens: 200 },
    keepAlive: "10m",
    numBatch: 64,
  });
  const body = bodyOf(sent);
  expect(body["messages"]).toEqual([
    { role: "system", content: "You are a fixture." },
    { role: "user", content: "What is this?", images: [PNG_BYTES] },
    {
      role: "assistant",
      content: "Checking.",
      ["tool_calls"]: [{ id: "call_a", function: { name: "get_weather", arguments: { city: "Paris" } } }],
      thinking: "I should check.",
    },
    { role: "tool", content: "18C", ["tool_name"]: "get_weather", ["tool_call_id"]: "call_a" },
    { role: "user", content: "Hello." },
  ]);
  expect(body["options"]).toEqual({ ["num_predict"]: 200, temperature: 0.5, ["num_ctx"]: CONTEXT_WINDOW, ["num_batch"]: 64 });
  expect(body["keep_alive"]).toBe("10m");
  expect(body["stream"]).toBe(true);
  // The OpenAI spellings the native route has no field for are not sent beside their translations.
  for (const key of ["max_tokens", "max_completion_tokens", "temperature", "stream_options", "reasoning_effort", "tool_choice", "parallel_tool_calls"]) {
    expect(body, key).not.toHaveProperty(key);
  }
});

test("the cache, session and antislop fields a row's own body declares stay in the native body, where the OpenAI spellings of the translated keys do not", async () => {
  const declared = {
    [ROUTE_BODY_KEY.cacheControl]: { type: "ephemeral" },
    [ROUTE_BODY_KEY.promptCacheKey]: "chat-key",
    [ROUTE_BODY_KEY.promptCacheRetention]: "24h",
    [ROUTE_BODY_KEY.promptCacheOptions]: { breakpoint: "auto" },
    [ROUTE_BODY_KEY.sessionId]: "session-1",
    [ANTISLOP_FIELDS.slopAllow]: ["Nate"],
  } satisfies JsonObject;
  const { sent } = await turn(ndjson(reply({ content: "ok" }), DONE), { extras: { ...declared, user: "u-1", ["logit_bias"]: { "1": -5 } } });
  const body = bodyOf(sent);
  for (const [key, value] of Object.entries(declared)) {
    expect(body[key], key).toEqual(value);
  }
  for (const key of ["user", "logit_bias"]) {
    expect(body, key).not.toHaveProperty(key);
  }
});

test("on a strict floor two user rows in a row go out as one message whose text joins theirs, since the route takes one string", async () => {
  const { sent } = await turn(ndjson(reply({ content: "ok" }), DONE), {
    history: [{ role: "user", content: [{ type: "text", text: "We knock." }] }, ASK],
  });
  expect(bodyOf(sent)["messages"]).toEqual([
    { role: "system", content: "You are a fixture." },
    { role: "user", content: joinRoleText(["We knock.", "Hello."]) },
  ]);
});

test("a structured turn's schema rides as `format`, reasoning off is `think: false`, and a row with no keep-alive or batch size sends neither", async () => {
  const schema = projectJsonSchema(z.object({ answer: z.string() }));
  const { sent } = await turn(ndjson(reply({ content: '{"answer":"yes"}' }), DONE), {
    params: { effort: "none" },
    responseFormat: { name: "answer", schema },
  });
  const body = bodyOf(sent);
  // The wire carries the bare schema: the draft marker the projection adds is not Ollama's to read.
  expect(body["format"]).toEqual({ type: "object", properties: { answer: { type: "string" } }, required: ["answer"], additionalProperties: false });
  expect(body["think"]).toBe(false);
  expect(body).not.toHaveProperty("keep_alive");
  expect(body["options"]).toEqual({ ["num_ctx"]: CONTEXT_WINDOW });
});

test("a remote image URL is refused before any send, where the same image inline is sent", async () => {
  const history = (url: string): readonly ChatHistoryMessage[] => [
    { role: "user", content: [{ type: "text", text: "What is this?" }, mediaPart({ kind: "image", url })] },
  ];
  const refused = await settledProviderError(() => turn(null, { history: history("https://images.example.test/orb.png") }));
  expect(refused.error).toMatchObject({ kind: "invalid", retryable: false });

  const inline = await turn(ndjson(reply({ content: "ok" }), DONE), { history: history(`data:image/png;base64,${PNG_BYTES}`) });
  expect(inline.sent).toHaveLength(1);
});

test("a streamed reply keeps its thinking, numbers a call that has no id, finishes as a tool turn, and carries the cached-prompt count", async () => {
  const { result } = await turn(
    ndjson(
      reply({ thinking: "Weather is needed." }),
      reply({ content: "Checking." }),
      reply({
        content: "",
        ["tool_calls"]: [
          { function: { name: "get_weather", arguments: { city: "Paris" } } },
          { id: "call_native", function: { name: "get_weather", arguments: { city: "Rome" } } },
        ],
      }),
      { ...DONE, ["prompt_eval_count"]: 12, ["eval_count"]: 5, ["prompt_eval_cached_count"]: 8 },
    ),
    { tools: [WEATHER] },
  );
  expect(result).toMatchObject({ reply: "Checking.", reasoning: "Weather is needed.", finishReason: "tool" });
  expect(result.toolCalls?.map((call) => ({ id: call.toolCallId, name: call.name, arguments: call.arguments }))).toEqual([
    { id: "call_0", name: "get_weather", arguments: '{"city":"Paris"}' },
    { id: "call_native", name: "get_weather", arguments: '{"city":"Rome"}' },
  ]);
  expect(result.usage).toMatchObject({ tokensIn: 12, tokensOut: 5, cacheReadTokens: 8 });
});

test("a reply the server cut at the output cap finishes as length, and a plain end as stop", async () => {
  const cut = await turn(ndjson(reply({ content: "Half a" }), { ...DONE, ["done_reason"]: "length" }));
  expect(cut.result).toMatchObject({ reply: "Half a", finishReason: "length" });
  const plain = await turn(ndjson(reply({ content: "Whole." }), DONE));
  expect(plain.result).toMatchObject({ reply: "Whole.", finishReason: "stop" });
});

test("a streamed reply the connection drops after its first line fails the turn for good, keeping its status, never as a short answer", async () => {
  // The control: the same first line, ended by the server, is the turn's answer.
  const whole = await turn(ndjson(reply({ content: "Half" }), DONE));
  expect(whole.result).toMatchObject({ reply: "Half", finishReason: "stop" });
  // A single scripted reply, so a retry would find the server silent and fail differently.
  const { error, value } = await settledProviderError(() => turn({ tornAfter: `${JSON.stringify(reply({ content: "Half" }))}\n` }));
  expect(value).toBeUndefined();
  expect(error).toMatchObject({ retryable: false, apiErrorStatus: 200 });
});

test("a refusal the server answers with its error line fails the turn in the server's words, without a retry", async () => {
  const words = "model 'qwen3.8:27b' not found";
  const { error } = await settledProviderError(() => turn({ status: 404, body: JSON.stringify({ error: words }) }));
  expect(error).toBeInstanceOf(ProviderError);
  expect(error).toMatchObject({ retryable: false, message: expect.stringContaining(words) });
  // The server's sentence, not the JSON line it arrived in.
  expect(present(error).message).not.toContain('{"error"');
});

test("a key the server echoes in its error line never reaches the turn's error", async () => {
  // The connection's own key, with no prefix a pattern could catch: only scrubbing the connection's secret removes it.
  const echoed = RUNTIME_KEY;
  const { error } = await settledProviderError(() => turn({ status: 401, body: JSON.stringify({ error: `bad credentials ${echoed}` }) }, { key: echoed }));
  expect(error).toBeInstanceOf(ProviderError);
  expect(present(error).message).toContain("bad credentials");
  expect(present(error).message).not.toContain(echoed);
});
