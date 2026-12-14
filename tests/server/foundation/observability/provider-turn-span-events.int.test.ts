// The timeline events a chat turn adds to the active span, read from the trace ring the composed root's executor reports
// into. A scripted SSE endpoint or the scripted SDK child is the only fake.
// @subject packages/server/src/foundation/observability/tracing.ts
// @subject packages/inference/src/backends/agent-sdk/runner.ts

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { toChatRequest } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { createObservabilityRings, initTracing, withRequestSpan } from "@orb/server/foundation/observability";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario } from "@orb/testkit/node/composed";
import type { AnthropicStreamEvent } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, messageEnd, messageStart, openAiServer, toolUseBlock, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../../inference/roles/runtime.fixtures.ts";

const MODEL = "claude-opus-5";
const FINGERPRINT = "fp_fixture_70d1a4";
const rings = createObservabilityRings();

type SpanEvents = NonNullable<ReturnType<typeof rings.traces.get>>["spans"][number]["events"];

const WEATHER_TOOL = {
  type: "function",
  name: "get_weather",
  description: "Weather for a city.",
  inputSchema: present(toolInputOf({ type: "object", properties: { city: { type: "string" } } })),
} as const;

/** One Anthropic turn run inside a request span, offering the weather tool unless `tools` says otherwise; the events
 *  that span recorded. */
async function turnSpanEvents(
  requestId: string,
  reply: readonly AnthropicStreamEvent[] = anthropicTextReply(MODEL, "ok"),
  tools: readonly (typeof WEATHER_TOOL)[] = [WEATHER_TOOL],
): Promise<SpanEvents> {
  initTracing();
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(anthropicSse(reply)) });
  const connection = await wireConnection(root, { task: "chat", providerId: "anthropic", model: MODEL, baseUrl: null, key: "sk-ant-not-a-real-key" });
  const runTurn = (): Promise<unknown> =>
    root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: { effort: "high" },
      systemPrompt: { static: "You are a helpful assistant.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
      ...(tools.length === 0 ? {} : { tools: [...tools] }),
    });
  await withRequestSpan({ traces: rings.traces, requestId }, "turn.request", {}, runTurn);
  return rings.traces.get(requestId)?.spans.flatMap((entry) => entry.events) ?? [];
}

/** One openai-compatible turn whose wire reports a model-mix fingerprint; the events its span recorded. */
async function fingerprintSpanEvents(requestId: string): Promise<SpanEvents> {
  initTracing();
  using server = openAiServer([], () => ({ fingerprint: FINGERPRINT }));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "span-model" });
  const runTurn = (): Promise<unknown> =>
    root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: {},
      systemPrompt: { static: "You are a helpful assistant.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
    });
  await withRequestSpan({ traces: rings.traces, requestId }, "turn.request", {}, runTurn);
  return rings.traces.get(requestId)?.spans.flatMap((entry) => entry.events) ?? [];
}

test("a turn adds its first delta, finish and cache events to the active span, the finish carrying the normalized and the raw stop word", async ({ ids }) => {
  const events = await turnSpanEvents(`turn-span:${ids.uuid()}`);
  const names = events.map((event) => event.name);
  expect(names).toEqual(expect.arrayContaining(["provider.first_delta", "provider.finish", "provider.cache"]));
  expect(events.find((event) => event.name === "provider.finish")?.attributes).toMatchObject({ finishReason: "stop", stopReason: "end_turn" });
});

test("a tool-calling turn counts its calls on the finish event and states the cache hit ratio, the cold turn's zero included", async ({ ids }) => {
  const toolTurn = (cache: { readonly cacheRead?: number; readonly cacheWrite?: number }): AnthropicStreamEvent[] => [
    messageStart(MODEL, { input: 5, ...cache }),
    ...toolUseBlock(0, { id: "toolu_1", name: "get_weather", inputJson: '{"city":"Paris"}' }),
    ...messageEnd({ stopReason: "tool_use" }),
  ];
  const warm = await turnSpanEvents(`turn-span-warm:${ids.uuid()}`, toolTurn({ cacheRead: 300, cacheWrite: 100 }));
  expect(warm.find((event) => event.name === "provider.finish")?.attributes).toMatchObject({
    finishReason: "tool",
    stopReason: "tool_use",
    toolCalls: 1,
  });
  expect(warm.find((event) => event.name === "provider.cache")?.attributes).toMatchObject({ readTokens: 300, writeTokens: 100, hitRatio: 0.75 });

  const cold = await turnSpanEvents(`turn-span-cold:${ids.uuid()}`, toolTurn({ cacheRead: 0, cacheWrite: 0 }));
  expect(cold.find((event) => event.name === "provider.cache")?.attributes).toMatchObject({ readTokens: 0, writeTokens: 0, hitRatio: 0 });
  // A turn that streamed no text has no first delta; one that did reaches the span with a non-negative time to it.
  expect(cold.map((event) => event.name)).not.toContain("provider.first_delta");
  const text = await turnSpanEvents(`turn-span-text:${ids.uuid()}`);
  expect(text.find((event) => event.name === "provider.first_delta")?.attributes?.["ttftMs"]).toBeGreaterThanOrEqual(0);
});

test("a turn offered no tools states no tool-call count on its finish event, and one whose tools went uncalled states zero", async ({ ids }) => {
  const toolless = (await turnSpanEvents(`turn-span-no-tools:${ids.uuid()}`, undefined, [])).find((event) => event.name === "provider.finish")?.attributes;
  // Positive control: the finish reached the span with its stop word; only the count is stated by absence.
  expect(toolless).toMatchObject({ finishReason: "stop" });
  expect(toolless).not.toHaveProperty("toolCalls");
  const uncalled = (await turnSpanEvents(`turn-span-uncalled:${ids.uuid()}`)).find((event) => event.name === "provider.finish")?.attributes;
  expect(uncalled).toMatchObject({ finishReason: "stop", toolCalls: 0 });
});

test("the finish event names the fingerprint the wire reported, so a trace tells a changed backend from a stable one", async ({ ids }) => {
  // A request id of its own: the ring seals ONE trace per id, so a repeat of the case above would read that trace.
  const events = await fingerprintSpanEvents(`fingerprint-span:${ids.uuid()}`);
  const finish = events.find((event) => event.name === "provider.finish");
  // Positive control: the turn's finish reached the span at all; only the fingerprint attribute is new.
  expect(finish?.attributes).toMatchObject({ finishReason: "stop" });
  expect(finish?.attributes).toMatchObject({ systemFingerprint: FINGERPRINT });
});

const SDK_SESSION = "7c1a0a8e-0f3b-4f55-9d0e-1c2b3a4d5e6f";
const SDK_USAGE = { ["input_tokens"]: 4, ["output_tokens"]: 2, ["cache_read_input_tokens"]: 300, ["cache_creation_input_tokens"]: 100 };

/** One agent-sdk turn on the scripted SDK child, run inside a request span; the events that span recorded. */
async function agentSdkSpanEvents(requestId: string): Promise<SpanEvents> {
  initTracing();
  await using edge = physicalSdkScenario({
    frames: [
      { type: "system", subtype: "init", ["session_id"]: SDK_SESSION, apiKeySource: "none", model: MODEL },
      {
        type: "assistant",
        ["session_id"]: SDK_SESSION,
        message: { role: "assistant", model: MODEL, content: [{ type: "text", text: "ok" }], ["stop_reason"]: "end_turn", usage: SDK_USAGE },
      },
      {
        type: "result",
        subtype: "success",
        ["session_id"]: SDK_SESSION,
        ["is_error"]: false,
        ["num_turns"]: 1,
        ["duration_api_ms"]: 5,
        ["ttft_ms"]: 3,
        ["total_cost_usd"]: 0,
        result: "ok",
        errors: [],
        ["permission_denials"]: [],
        usage: SDK_USAGE,
        modelUsage: {},
      },
    ],
  });
  await using root = await createRuntimeRoot({ sdkSpawn: edge.spawn });
  const connection = await wireConnection(root, { task: "chat", providerId: "claude-sub", model: MODEL, api: "agent-sdk" });
  const runTurn = (): Promise<unknown> =>
    root.app.runtime.executor.runChatTurn(
      toChatRequest({
        connection,
        params: {},
        systemPrompt: { static: "You are a helpful assistant.", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
        chatId: undefined,
        signal: new AbortController().signal,
      }),
    );
  await withRequestSpan({ traces: rings.traces, requestId }, "turn.request", {}, runTurn);
  return rings.traces.get(requestId)?.spans.flatMap((entry) => entry.events) ?? [];
}

test("an agent-sdk turn adds the same first delta, finish and cache events to the span as an HTTP wire's turn", async ({ ids }) => {
  const events = await agentSdkSpanEvents(`agent-sdk-span:${ids.uuid()}`);
  expect(events.find((event) => event.name === "provider.first_delta")?.attributes).toMatchObject({ ttftMs: 3 });
  expect(events.find((event) => event.name === "provider.finish")?.attributes).toMatchObject({ finishReason: "stop", stopReason: "end_turn" });
  // The runtime places its own cache breakpoints, so none are ours to count; the hit ratio is the usage's own.
  expect(events.find((event) => event.name === "provider.cache")?.attributes).toMatchObject({
    breakpointsPlaced: 0,
    readTokens: 300,
    writeTokens: 100,
    hitRatio: 0.75,
  });
});
