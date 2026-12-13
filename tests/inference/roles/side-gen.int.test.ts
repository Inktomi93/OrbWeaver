// @subject packages/inference/src/roles/side-gen.ts
// @subject packages/inference/src/roles/executor.ts

import { setImmediate } from "node:timers/promises";
import type { Capability, Task } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  contextLimitSource,
  OPENROUTER_PROVIDER_ID,
  requireGenerationRead,
  SETTABLE_WINDOW_FLOOR,
  VLLM_PROVIDER_ID,
  WARNING_CODE,
  WIRE_DEFAULT_FEATURES,
} from "@orb/contracts/inference";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ProviderExecutor, Resolved } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { UserId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { createControlledTimers, createFrozenClock, finiteReplies, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { physicalSdkScenario } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import {
  anthropicSse,
  anthropicTextReply,
  openAiServer,
  recordRequest,
  resolvedFor,
  SLEEP_PROBE_SUFFIX,
  textMessage,
  transcriptConnection,
} from "@orb/testkit/node/helpers";
import { vi } from "vitest";
import { z } from "zod";
import { CHAT_TEMPLATE_ROLES_REFUSAL } from "#inference/backends/openai-compat/server-refusals.ts";
import { anthropicOwnerDigest, createRuntimeRoot, generationCapability, observeRuntimeTimers, wireConnection } from "./runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";

const OLLAMA_URL = "http://127.0.0.1:11434/v1";

const NO_REASONING: Capability = generationCapability({ reasoning: { mode: "none", enabled: false } });

function warnedCodes(lines: readonly (readonly unknown[])[]): readonly unknown[] {
  return lines.flatMap(([fields]) => (isPlainObject(fields) && fields["event"] === "provider.resolve-warning" ? [fields["code"]] : []));
}

function userTextOf(body: Record<string, unknown>): string {
  return JSON.stringify(body["messages"] ?? []);
}

const ITEM = { systemPrompt: "Summarize.", userPrompt: "A long scene." } as const;

function openRouterConnection<T extends Extract<Task, "summarize" | "structured">>(
  root: ServerTestHarness,
  task: T,
  model: string,
  extras?: Readonly<Record<string, JsonValue>>,
): Promise<Resolved<T>> {
  return wireConnection(root, { task, providerId: OPENROUTER_PROVIDER_ID, model, ...(extras === undefined ? {} : { extras }) });
}

function agentConnection<T extends Extract<Task, "summarize" | "structured">>(root: ServerTestHarness, task: T, model: string): Promise<Resolved<T>> {
  return wireConnection(root, { task, providerId: "claude-sub", model });
}

test("(1) an OpenRouter summarize carries the connection's provider routing, data-collection preference, fallback models and plugins", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const executor = root.app.runtime.executor;
  const extras = { provider: { ["data_collection"]: "deny", only: ["Anthropic"] }, models: ["anthropic/claude-sonnet-5.5", "openai/gpt-6-luna"] };
  await executor.summarize({
    signal: new AbortController().signal,
    connection: await openRouterConnection(root, "summarize", "anthropic/claude-sonnet-5.5", extras),
    inputs: [ITEM],
    effort: "none",
    maxTokens: 128,
  });
  const body = recorded[0]?.body ?? {};
  expect(body["provider"]).toEqual({ ["data_collection"]: "deny", only: ["Anthropic"] });
  expect(body["models"]).toEqual(["anthropic/claude-sonnet-5.5", "openai/gpt-6-luna"]);
  expect(body["plugins"]).toEqual([{ id: "context-compression", enabled: false }]);
});

test("(1) an OpenRouter Claude summarize with no routing of its own pins no upstream, as a chat turn does not", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const executor = root.app.runtime.executor;
  await executor.summarize({
    signal: new AbortController().signal,
    connection: await openRouterConnection(root, "summarize", "anthropic/claude-sonnet-5.5"),
    inputs: [ITEM],
    effort: "none",
    maxTokens: 128,
  });
  // The router's own body fields rode, so the missing routing block is the route's choice, not a dropped body.
  expect(recorded[0]?.body["plugins"]).toEqual([{ id: "context-compression", enabled: false }]);
  expect(recorded[0]?.body["provider"]).toBeUndefined();
});

test("(2) an extras key on an OpenRouter connection rides the item's request body, and nothing is logged as dropped", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  using warning = vi.spyOn(root.logger, "warn");
  const executor = root.app.runtime.executor;
  await executor.summarize({
    signal: new AbortController().signal,
    connection: await openRouterConnection(root, "summarize", "anthropic/claude-sonnet-5.5", { ["top_secret_knob"]: 1 }),
    inputs: [ITEM],
    effort: "none",
    maxTokens: 128,
  });
  expect(recorded[0]?.body["top_secret_knob"]).toBe(1);
  expect(warnedCodes(warning.mock.calls)).not.toContain(WARNING_CODE.customParametersIgnored);
});

test("(3) a 429 on one item is retried before anything streamed, and the batch completes", async () => {
  const recorded: RecordedRequest[] = [];
  let calls = 0;
  const timer = observeRuntimeTimers();
  using server = openAiServer(
    recorded,
    () => {
      calls += 1;
      return calls === 1 ? { status: 429, error: "rate limited" } : { content: "a summary" };
    },
    2,
  );
  await using root = await createRuntimeRoot({
    providerFetch: server.execute,
    timers: timer.timers,
  });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: VLLM_PROVIDER_ID,
    model: "m",
    capability: NO_REASONING,
    baseUrl: LOCAL_URL,
    declaredFeatures: { requestTimeoutMs: 50 },
  });
  const cancel = new AbortController();
  const outcome = executor.summarize({ connection, inputs: [ITEM], signal: cancel.signal }).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  await using _retryRequest = {
    async [Symbol.asyncDispose](): Promise<void> {
      cancel.abort();
      await outcome;
    },
  };
  const backoff = await Promise.race([
    timer.next((window) => recorded.length === 1 && window.ms !== connection.features.requestTimeoutMs, cancel.signal),
    outcome.then(() => {
      throw new Error("the rate-limited operation settled before requesting its retry window");
    }),
  ]);
  expect(recorded).toHaveLength(1);
  backoff.fire();
  const settled = await outcome;
  if (!settled.ok) {
    throw settled.error;
  }
  const result = settled.value;
  expect(result.items.map((item) => item.text)).toEqual(["a summary"]);
  expect(recorded).toHaveLength(2);
});

function stalledServer(): { readonly fetch: typeof fetch; readonly nextBody: () => Promise<void> } {
  const receipts: PromiseWithResolvers<void>[] = [];
  let received = 0;
  let consumed = 0;
  const receiptAt = (index: number): PromiseWithResolvers<void> => {
    const receipt = receipts[index] ?? Promise.withResolvers<void>();
    receipts[index] = receipt;
    return receipt;
  };
  return {
    nextBody: () => receiptAt(consumed++).promise,
    fetch: (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.url.endsWith(SLEEP_PROBE_SUFFIX)) {
        return Promise.resolve(Response.json({ ["is_sleeping"]: false }));
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller): void {
          request.signal.addEventListener("abort", () => controller.error(request.signal.reason), { once: true });
        },
      });
      receiptAt(received++).resolve();
      return Promise.resolve(new Response(body, { headers: { "content-type": "text/event-stream" } }));
    },
  };
}

async function idleFailure<T>(
  call: (signal: AbortSignal) => Promise<T>,
  edge: ReturnType<typeof stalledServer>,
  timer: ReturnType<typeof observeRuntimeTimers>,
): Promise<T> {
  const cleanup = new AbortController();
  const outcome = call(cleanup.signal).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  let awaitingBody = true;
  let firedIdle = false;
  try {
    while (true) {
      const bodyPhase = awaitingBody;
      const window = await Promise.race([outcome.then(() => undefined), timer.next((requested) => requested.ms === 50 || !bodyPhase, cleanup.signal)]);
      if (window === undefined) {
        break;
      }
      if (window.ms === 50) {
        await edge.nextBody();
        firedIdle = true;
        awaitingBody = false;
      } else {
        awaitingBody = true;
      }
      expect(window.live(), "the accepted body or retry still holds its requested window").toBe(true);
      window.fire();
    }
  } finally {
    cleanup.abort();
    await outcome;
  }
  const result = await outcome;
  expect(firedIdle, "the accepted body reached the declared 50ms idle boundary").toBe(true);
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

async function cancelledAtBody<T>(call: (signal: AbortSignal) => Promise<T>, edge: ReturnType<typeof stalledServer>): Promise<T> {
  const cancel = new AbortController();
  const outcome = call(cancel.signal).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  try {
    await edge.nextBody();
  } finally {
    cancel.abort(new Error("network timeout"));
    await outcome;
  }
  const result = await outcome;
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

test("(3) a stalled body trips at the row's requestTimeoutMs as a retryable server failure on summarize and chat alike", async () => {
  const edge = stalledServer();
  const timer = observeRuntimeTimers();
  await using root = await createRuntimeRoot({ providerFetch: edge.fetch, timers: timer.timers });
  const executor = root.app.runtime.executor;
  const declaredFeatures = { requestTimeoutMs: 50 };
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: VLLM_PROVIDER_ID,
    model: "m",
    capability: NO_REASONING,
    baseUrl: LOCAL_URL,
    declaredFeatures,
  });
  const stalled = { name: "ProviderError", kind: "server", retryable: true };
  await expect(idleFailure((signal) => executor.summarize({ connection, inputs: [ITEM], signal }), edge, timer)).rejects.toMatchObject(stalled);
  const chat = await wireConnection(root, {
    task: "chat",
    providerId: VLLM_PROVIDER_ID,
    model: "m",
    capability: NO_REASONING,
    baseUrl: LOCAL_URL,
    declaredFeatures,
  });
  const turn = (signal?: AbortSignal): ReturnType<ProviderExecutor["runChatTurn"]> =>
    executor.runChatTurn({
      connection: transcriptConnection(chat),
      params: {},
      systemPrompt: { static: "S.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Go." }] }],
      signal: signal ?? new AbortController().signal,
    });
  await expect(idleFailure(turn, edge, timer)).rejects.toMatchObject(stalled);
  await expect(cancelledAtBody(turn, edge)).rejects.toMatchObject({ kind: "aborted", retryable: false });
});

for (const providerId of ["anthropic", "google"] as const) {
  test(`a stalled ${providerId} chat and side generation trip retryably; caller cancellation does not`, async () => {
    const edge = stalledServer();
    const timer = observeRuntimeTimers();
    await using root = await createRuntimeRoot({ providerFetch: edge.fetch, timers: timer.timers });
    const executor = root.app.runtime.executor;
    const connection = await wireConnection(root, {
      task: "chat",
      providerId,
      model: providerId === "google" ? "gemini-3.8-flash" : "claude-sonnet-5-5",
      capability: NO_REASONING,
      declaredFeatures: { requestTimeoutMs: 50 },
      key: "test-key",
    });
    const turn = (signal?: AbortSignal): ReturnType<ProviderExecutor["runChatTurn"]> =>
      executor.runChatTurn({
        connection: transcriptConnection(connection),
        params: {},
        systemPrompt: { static: "S.", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "Go." }] }],
        signal: signal ?? new AbortController().signal,
      });
    await expect(idleFailure(turn, edge, timer)).rejects.toMatchObject({ kind: "server", retryable: true });
    const summarize = await wireConnection(root, {
      task: "summarize",
      providerId,
      model: connection.model,
      capability: NO_REASONING,
      declaredFeatures: { requestTimeoutMs: 50 },
    });
    await expect(idleFailure((signal) => executor.summarize({ connection: summarize, inputs: [ITEM], signal }), edge, timer)).rejects.toMatchObject({
      kind: "server",
      retryable: true,
    });
    await expect(cancelledAtBody(turn, edge)).rejects.toMatchObject({ kind: "aborted", retryable: false });
  });
}

test("a stalled Google embed trips retryably while caller cancellation remains aborted", async () => {
  const edge = stalledServer();
  const timer = observeRuntimeTimers();
  await using root = await createRuntimeRoot({ providerFetch: edge.fetch, timers: timer.timers });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: "google",
    model: "gemini-embedding-2",
    capability: { kind: "embedding", embedding: { dims: 3, maxInputTokens: 2048, mrl: true, input: ["text"], output: ["vector"], instructionAware: false } },
    declaredFeatures: { requestTimeoutMs: 50 },
    key: "test-key",
  });
  const call = (signal: AbortSignal): ReturnType<ProviderExecutor["embed"]> => executor.embed({ connection, input: "Go.", signal });
  await expect(idleFailure(call, edge, timer)).rejects.toMatchObject({ kind: "server", retryable: true });
  await expect(cancelledAtBody(call, edge)).rejects.toMatchObject({ kind: "aborted", retryable: false });
});

test("(4) a row with shipped pricing reports the item's estimated cost", async () => {
  using server = openAiServer([], () => ({ usage: { prompt: 1000, completion: 500 } }));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: VLLM_PROVIDER_ID,
    model: "m",
    capability: NO_REASONING,
    baseUrl: LOCAL_URL,
    declaredFeatures: { pricing: { inputPerMTok: 3, outputPerMTok: 15 } },
  });
  const result = await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM] });
  // 1000 input tokens at $3 and 500 output tokens at $15 per million.
  expect(result.items[0]?.usage.costUsd).toBeCloseTo(0.0105, 12);
});

test("(5) a role cap above the model's own output cap is clamped to it", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const executor = root.app.runtime.executor;
  const capability = generationCapability({
    reasoning: { mode: "none", enabled: false },
    output: { maxTokens: { min: 1, max: 1000 }, structured: ["schema"], modalities: ["text"] },
  });
  const connection = await wireConnection(root, { task: "summarize", providerId: VLLM_PROVIDER_ID, model: "m", capability, baseUrl: LOCAL_URL });
  await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], maxTokens: 5000 });
  expect(recorded[0]?.body["max_tokens"]).toBe(1000);
});

function anthropicServer(recorded: RecordedRequest[]): typeof fetch {
  return async (input, init): Promise<Response> => {
    const captured = await recordRequest(input, init);
    const { body } = captured;
    recorded.push(captured);
    return Promise.resolve(body["stream"] === true ? anthropicSse(anthropicTextReply("claude")) : Response.json(textMessage("claude")));
  };
}

test("(6) a direct Anthropic summarize carries the connection's inference geography and each funder's own metadata digest", async () => {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({ providerFetch: anthropicServer(recorded) });
  const executor = root.app.runtime.executor;
  const model = "claude-opus-5-5";
  const funders: readonly UserId[] = [root.ownerId, (await root.actor()).id];
  for (const owner of funders) {
    const connection = await wireConnection(root, {
      task: "summarize",
      providerId: "anthropic",
      model,
      baseUrl: null,
      key: "sk-ant-not-a-real-key",
      extras: { inferenceGeo: "us" },
      owner,
    });
    await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], maxTokens: 128 });
  }
  expect(recorded.map(({ body }) => body["inference_geo"])).toEqual(["us", "us"]);
  expect(recorded.map(({ body }) => body["metadata"])).toEqual(funders.map((owner) => ({ ["user_id"]: anthropicOwnerDigest(owner) })));
});

test("a structured item on a strict-floor model keeps its native schema vehicle and sends its one user turn as written", async () => {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({ providerFetch: anthropicServer(recorded) });
  // Claude Haiku 4.5's curated floor is strict.
  const connection = await wireConnection(root, {
    task: "structured",
    providerId: "anthropic",
    model: "claude-haiku-4-5",
    baseUrl: null,
    key: "sk-ant-not-a-real-key",
  });
  const format: ResponseFormat = { name: "row", schema: projectJsonSchema(z.object({ ok: z.boolean() })) };
  await root.app.runtime.executor
    .structured({ signal: new AbortController().signal, connection, inputs: [ITEM], responseFormat: format })
    .catch((error: unknown) => error);
  const { body } = nonEmpty(recorded)[0];
  expect(body["output_config"]).toEqual({ format: { type: "json_schema", schema: expect.objectContaining({ properties: { ok: { type: "boolean" } } }) } });
  expect(body["tools"]).toBeUndefined();
  expect(body["messages"]).toEqual([{ role: "user", content: [{ type: "text", text: ITEM.userPrompt }] }]);
});

const SESSION_ID = "a95fcd1f-a1ca-42db-ac6c-de6b1f01091d";

function agentFrames(model: string, structuredOutput?: unknown): Record<string, unknown>[] {
  return [
    { type: "system", subtype: "init", ["session_id"]: SESSION_ID, apiKeySource: "none", model },
    { type: "assistant", ["session_id"]: SESSION_ID, message: { content: [{ type: "text", text: "a summary" }], ["stop_reason"]: "end_turn" } },
    {
      type: "result",
      subtype: "success",
      ["session_id"]: SESSION_ID,
      ["is_error"]: false,
      ["num_turns"]: 1,
      ["duration_api_ms"]: 5,
      ["terminal_reason"]: "completed",
      ["stop_reason"]: "end_turn",
      errors: [],
      ["permission_denials"]: [],
      ["total_cost_usd"]: 0,
      usage: { ["input_tokens"]: 5, ["output_tokens"]: 3 },
      modelUsage: {},
      ...(structuredOutput === undefined ? {} : { ["structured_output"]: structuredOutput }),
    },
  ];
}

test("(7) agent-sdk summarize runs a preset's effort with thinking on, and a role temperature the model does not take raises no dropped-knob warning", async () => {
  await using edge = physicalSdkScenario({ frames: agentFrames("claude-opus-5-5") });
  const model = "claude-opus-5-5";
  await using root = await createRuntimeRoot({ sdkSpawn: edge.spawn });
  using warning = vi.spyOn(root.logger, "warn");
  const executor = root.app.runtime.executor;
  const result = await executor.summarize({
    signal: new AbortController().signal,
    connection: await agentConnection(root, "summarize", model),
    inputs: [ITEM],
    effort: "high",
    temperature: 0.5,
  });
  expect(result.items.map((item) => item.text)).toEqual(["a summary"]);
  expect(edge.args[0]).toContain("--thinking=adaptive");
  expect(edge.args[0]).toContain("--effort=high");
  expect(edge.environments[0]?.["CLAUDE_CODE_DISABLE_THINKING"]).toBeUndefined();
  // The model takes no sampler, so the temperature is removed before the turn (D68) and nothing names it.
  expect(warnedCodes(warning.mock.calls)).not.toContain(WARNING_CODE.samplingKnobDropped);
});

test("(7) agent-sdk structured still refuses a turn that produced no structured_output frame", async () => {
  const model = "claude-opus-5-5";
  await using root = await createRuntimeRoot({ sdkSpawn: physicalSdkScenario({ frames: agentFrames(model) }).spawn });
  const executor = root.app.runtime.executor;
  const format: ResponseFormat = {
    name: "row",
    schema: projectJsonSchema(z.object({ ok: z.boolean() })),
  };
  await expect(
    executor.structured({
      signal: new AbortController().signal,
      connection: await agentConnection(root, "structured", model),
      inputs: [ITEM],
      responseFormat: format,
    }),
  ).rejects.toMatchObject({
    kind: "invalid",
  });
});

test("(3) a wedged agent-sdk item with no caller signal is aborted at the row's idle ceiling and fails retryably", async () => {
  const model = "claude-opus-5-5";
  await using edge = physicalSdkScenario({ frames: agentFrames(model).slice(0, 1), hang: true });
  using timers = createControlledTimers(createFrozenClock());
  await using root = await createRuntimeRoot({ sdkSpawn: edge.spawn, timers });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: "claude-sub",
    model,
    key: "sk-ant-oat-not-a-real-token",
    declaredFeatures: { requestTimeoutMs: 50 },
  });
  const outcome = executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM] }).catch((error: unknown) => error);
  // A failed setup assertion must still cancel the real Query and await its operation's settlement.
  await using _idleQuery = {
    async [Symbol.asyncDispose](): Promise<void> {
      try {
        await root.app.runtime.agentSdk.settle();
      } finally {
        await outcome;
      }
    },
  };
  await edge.initialized;
  expect(timers.armed()).toContain(50);
  timers.advance(50);
  expect(await outcome).toMatchObject({ kind: "server", retryable: true });
  expect(edge.children).toHaveLength(1);
  const [child] = nonEmpty(edge.children);
  expect(child.exitCode ?? child.signalCode ?? null).not.toBeNull();
  // The caller's own cancel inside the same window stays a non-retryable abort.
  const cancel = new AbortController();
  await using cancellationEdge = physicalSdkScenario({ frames: agentFrames(model).slice(0, 1), hang: true });
  using callerTimers = createControlledTimers(createFrozenClock());
  await using callerRoot = await createRuntimeRoot({ sdkSpawn: cancellationEdge.spawn, timers: callerTimers });
  const caller = callerRoot.app.runtime.executor;
  const callerConnection = await wireConnection(callerRoot, { task: "summarize", providerId: "claude-sub", model, declaredFeatures: { requestTimeoutMs: 50 } });
  const cancelled = caller.summarize({ connection: callerConnection, inputs: [ITEM], signal: cancel.signal }).catch((error: unknown) => error);
  await using _callerQuery = {
    async [Symbol.asyncDispose](): Promise<void> {
      try {
        await callerRoot.app.runtime.agentSdk.settle();
      } finally {
        await cancelled;
      }
    },
  };
  await cancellationEdge.initialized;
  expect(callerTimers.armed()).toContain(50);
  cancel.abort(new Error("network timeout"));
  expect(await cancelled).toMatchObject({ kind: "aborted", retryable: false });
  expect(callerTimers.armed()).toEqual([]);
  expect(cancellationEdge.children).toHaveLength(1);
  const [cancelledChild] = nonEmpty(cancellationEdge.children);
  expect(cancelledChild.exitCode ?? cancelledChild.signalCode ?? null).not.toBeNull();
});

// One item past the default cap of 4, so a peak of 4 reads as the cap and not as the item count. Every item is a real child process.
const FAN_OUT_ITEMS = 5;

test("(3) agent-sdk side generation fans out to the connection's utility calls at once, 4 when it states none", async () => {
  const model = "claude-opus-5-5";
  const run = async (declaredFeatures: { readonly concurrency?: { readonly summarize: number } }): Promise<number> => {
    await using edge = physicalSdkScenario({ frames: agentFrames(model), delayMs: 20 });
    await using root = await createRuntimeRoot({ sdkSpawn: edge.spawn });
    const executor = root.app.runtime.executor;
    const connection = await wireConnection(root, {
      task: "summarize",
      providerId: "claude-sub",
      model,
      key: "sk-ant-oat-not-a-real-token",
      declaredFeatures,
    });
    await executor.summarize({ signal: new AbortController().signal, connection, inputs: Array.from({ length: FAN_OUT_ITEMS }, () => ITEM) });
    return edge.peak();
  };
  expect(await run({})).toBe(4);
  expect(await run({ concurrency: { summarize: 2 } })).toBe(2);
});

// One item past the wire default's cap, so a peak at the cap reads as the cap and not as the item count.
const HTTP_FAN_OUT_ITEMS = WIRE_DEFAULT_FEATURES.concurrency.summarize + 1;

test("(3) direct Anthropic side generation fans out to the wire default of the folded features when the row states none, and to its own cap when it does", async () => {
  const model = "claude-opus-5-5";
  const run = async (declaredFeatures: { readonly concurrency?: { readonly summarize: number } }): Promise<number> => {
    let inFlight = 0;
    let peak = 0;
    // Each request stays open for a few event-loop turns, so the items the cap admits together are all in flight at once.
    const providerFetch: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ data: [] });
      }
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      for (let turn = 0; turn < HTTP_FAN_OUT_ITEMS; turn += 1) {
        await setImmediate();
      }
      inFlight -= 1;
      return anthropicSse(anthropicTextReply(model, "a summary"));
    };
    await using root = await createRuntimeRoot({ providerFetch });
    const connection = await wireConnection(root, {
      task: "summarize",
      providerId: "anthropic",
      model,
      baseUrl: null,
      key: "sk-ant-not-a-real-key",
      declaredFeatures,
    });
    await root.app.runtime.executor.summarize({
      signal: new AbortController().signal,
      connection,
      inputs: Array.from({ length: HTTP_FAN_OUT_ITEMS }, () => ITEM),
      maxTokens: 128,
    });
    return peak;
  };
  expect(await run({})).toBe(WIRE_DEFAULT_FEATURES.concurrency.summarize);
  expect(await run({ concurrency: { summarize: 2 } })).toBe(2);
});

test("(8) a word-keyed logit bias resolves to token ids through the server's tokenizer", async () => {
  const chats: RecordedRequest[] = [];
  using chat = openAiServer(chats, () => ({}));
  const server: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/tokenize")) {
      const word = z.string().parse((await recordRequest(request)).body["prompt"]);
      const ids = Array.from(word).map((char) => char.codePointAt(0) ?? 0);
      return Promise.resolve(Response.json({ count: ids.length, ["max_model_len"]: 4096, tokens: ids, ["token_strs"]: Array.from(word) }));
    }
    return chat.execute(request);
  };
  await using root = await createRuntimeRoot({ providerFetch: server });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: VLLM_PROVIDER_ID,
    model: "local-model",
    baseUrl: LOCAL_URL,
  });
  await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], logitBias: { ["Ela"]: -100 } });
  expect(chats[0]?.body["logit_bias"]).toEqual({ "69": -100, "108": -100, "97": -100 });
});

// A side generation sends the expansion its route probe minted, and reads no list again: the probe and the send weigh
// one value, so a list edited between them cannot split them. Red when the send re-expands: it reads the edited list
// and biases the phrase the probe never weighed.
test("(8b) a summarize call that carries its probe's expansion sends that expansion, not a fresh read", async () => {
  const chats: RecordedRequest[] = [];
  using chat = openAiServer(chats, () => ({}), 2);
  const server: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/tokenize")) {
      const word = z.string().parse((await recordRequest(request)).body["prompt"]);
      const ids = Array.from(word).map((char) => char.codePointAt(0) ?? 0);
      return Promise.resolve(Response.json({ count: ids.length, ["max_model_len"]: 4096, tokens: ids, ["token_strs"]: Array.from(word) }));
    }
    return chat.execute(request);
  };
  await using root = await createRuntimeRoot({ providerFetch: server });
  const caller = await root.internalCallerFor(root.ownerId);
  const list = await caller.wordLists.create({ name: "Tells", effect: -50, entries: ["Ela"] });
  const connection = await wireConnection(root, { task: "summarize", providerId: VLLM_PROVIDER_ID, model: "local-model", baseUrl: LOCAL_URL });
  const preset = { wordLists: ["Tells"] };
  const words = await root.app.runtime.wordedIntent(connection, preset, null);
  await caller.wordLists.update({ id: list.id, add: ["Bo"] });

  const executor = root.app.runtime.executor;
  await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], ...preset, words });
  expect(chats[0]?.body["logit_bias"]).toEqual({ "69": -50, "108": -50, "97": -50 });
  // Control: a call with no minted expansion reads the list as it stands, edit included.
  await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], ...preset });
  expect(chats[1]?.body["logit_bias"]).toEqual({ "69": -50, "108": -50, "97": -50, "66": -50, "111": -50 });
});

test("(9) a chat template's role refusal on summarize reads as the chat turn's fix, and is not retried", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ status: 500, error: "System message must be at the beginning." }));
  await using root = await createRuntimeRoot({
    providerFetch: server.execute,
  });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: "llama-cpp",
    model: "local-model",
    baseUrl: LOCAL_URL,
  });
  const failure = await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM] }).catch((err: unknown) => err);
  expect(failure).toMatchObject({ kind: "invalid", retryable: false });
  expect(failure instanceof Error ? failure.message : failure).toContain(CHAT_TEMPLATE_ROLES_REFUSAL);
  expect(recorded).toHaveLength(1);
});

test("(10) an unterminated <think> block at the output cap leaves an empty summary, neither its tag nor its reasoning", async () => {
  using server = openAiServer([], () => ({ content: "<think>weighing which beats matter and never closing", finish: "length" }));
  await using root = await createRuntimeRoot({
    providerFetch: server.execute,
  });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "m",
    capability: NO_REASONING,
    baseUrl: LOCAL_URL,
  });
  const result = await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], maxTokens: 64 });
  expect(result.items[0]?.text).toBe("");
});

test("(10) a literal think tag inside a structured payload stays the payload's own content", async () => {
  const payload = JSON.stringify({ note: "<think>the card says this aloud</think> and goes on" });
  using server = openAiServer([], () => ({ content: payload }));
  await using root = await createRuntimeRoot({
    providerFetch: server.execute,
  });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "structured",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "m",
    capability: NO_REASONING,
    baseUrl: LOCAL_URL,
  });
  const responseFormat: ResponseFormat = { name: "row", schema: projectJsonSchema(z.object({ note: z.string() })) };
  const result = await executor.structured({ signal: new AbortController().signal, connection, inputs: [ITEM], responseFormat });
  expect(result.items[0]?.text).toBe(payload);
});

test("(10) the Utility preset's own tag pair splits a summarize reply in place of the house pair", async () => {
  using server = openAiServer([], () => ({ content: "<reason>which beats matter</reason>The scene, summarized." }));
  await using root = await createRuntimeRoot({
    providerFetch: server.execute,
  });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "m",
    capability: NO_REASONING,
    baseUrl: LOCAL_URL,
  });
  const result = await executor.summarize({
    signal: new AbortController().signal,
    connection,
    inputs: [ITEM],
    reasoningTags: { prefix: "<reason>", suffix: "</reason>" },
  });
  expect(result.items[0]?.text).toBe("The scene, summarized.");
});

test("(10) a role tag pair wrapped in whitespace splits on its trimmed form, ST's default pair included", async () => {
  for (const [tag, pair] of [
    ["think", { prefix: "<think>\n", suffix: "\n</think>" }],
    ["reason", { prefix: "<reason>\n", suffix: "\n</reason>" }],
  ] as const) {
    using server = openAiServer([], () => ({ content: `<${tag}>which beats matter</${tag}>The scene, summarized.` }));
    await using root = await createRuntimeRoot({
      providerFetch: server.execute,
    });
    const executor = root.app.runtime.executor;
    const connection = await wireConnection(root, {
      task: "summarize",
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      model: "m",
      capability: NO_REASONING,
      baseUrl: LOCAL_URL,
    });
    const result = await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], reasoningTags: pair });
    expect(result.items[0]?.text, tag).toBe("The scene, summarized.");
  }
});

test("(10) a role tag pair the splitter cannot carry falls back to the house pair", async () => {
  using server = openAiServer([], () => ({ content: "<think>which beats matter</think>The scene, summarized." }));
  await using root = await createRuntimeRoot({
    providerFetch: server.execute,
  });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "m",
    capability: NO_REASONING,
    baseUrl: LOCAL_URL,
  });
  const result = await executor.summarize({
    signal: new AbortController().signal,
    connection,
    inputs: [ITEM],
    reasoningTags: { prefix: "[thinking]", suffix: "[/thinking]" },
  });
  expect(result.items[0]?.text).toBe("The scene, summarized.");
});

test("(10) items sharing a static system prompt on an OpenRouter Claude route each place its cache breakpoint", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}), 2);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const executor = root.app.runtime.executor;
  const shared = "You are a careful summarizer. ".repeat(40);
  await executor.summarize({
    signal: new AbortController().signal,
    connection: await openRouterConnection(root, "summarize", "anthropic/claude-sonnet-5.5"),
    inputs: [
      { systemPrompt: shared, userPrompt: "One." },
      { systemPrompt: shared, userPrompt: "Two." },
    ],
    effort: "none",
    maxTokens: 128,
  });
  expect(recorded).toHaveLength(2);
  for (const request of recorded) {
    const messages = request.body["messages"];
    if (!Array.isArray(messages)) {
      throw new Error("the physical cache request carried no messages array");
    }
    expect(JSON.stringify(messages[0])).toContain("cache_control");
  }
});

/** One scripted turn on Ollama's chat path, in the order the runtime asks: the prompt-render probe, or a generation. */
type OllamaTurn = "render" | { readonly content: string };

interface OllamaServer extends Disposable {
  readonly execute: typeof fetch;
}

/** Answer exactly `turns` chat calls in order, its model list every time, and each other metadata read once. A call out
 *  of order or past the end throws, and a turn or read never asked for fails disposal. The identity probes every
 *  detecting row dials first are answered the way a real Ollama answers them: its root line, and a 404 for the other
 *  servers' routes (a 404 is an answer, not an unreachable host), so detection names the row this connection already is.
 *  Declare it with `using` before the root that spends it. */
function ollamaServer(recorded: RecordedRequest[], turns: readonly OllamaTurn[], trained: number | null = 32_768): OllamaServer {
  using construction = new DisposableStack();
  const nextTurn = construction.use(finiteReplies("ollama", turns)).take;
  const reads = new Map<string, JsonValue>([
    ["/api/version", { version: "0.15.5" }],
    ["/api/ps", { models: [] }],
    [
      "/api/show",
      {
        parameters: "",
        capabilities: ["completion"],
        ["model_info"]: { "general.architecture": "qwen3", ...(trained === null ? {} : { "qwen3.context_length": trained }) },
      },
    ],
  ]);
  let lists = 0;
  construction.defer(() => {
    if (reads.size > 0) {
      throw new Error(`the ollama script left ${[...reads.keys()].join(", ")} unread`);
    }
    if (lists === 0) {
      throw new Error("the ollama script was never asked for its model list");
    }
  });
  /** Everything that does not spend a turn: each model-list read (the detector and the warm both dial it), Ollama's
   *  root line, the other servers' routes answered as a real Ollama answers them (a 404 is an answer, not an
   *  unreachable host), and each metadata read once. `undefined` for a path that is not scripted here. */
  const fixedAnswer = (path: string): Response | undefined => {
    if (path === "/v1/models") {
      lists += 1;
      return Response.json({ data: [{ id: "qwen3.8:27b" }] });
    }
    if (path === "/api/extra/version" || path === "/props") {
      return new Response("404 page not found", { status: 404 });
    }
    if (path === "/") {
      return new Response("Ollama is running");
    }
    const read = reads.get(path);
    if (read === undefined) {
      return undefined;
    }
    reads.delete(path);
    return Response.json(read);
  };
  const execute: typeof fetch = async (input, init): Promise<Response> => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    const answered = fixedAnswer(path);
    if (answered !== undefined) {
      return answered;
    }
    if (path !== "/api/chat") {
      throw new Error(`the physical Ollama script has no reply for ${path}`);
    }
    const turn = nextTurn();
    const captured = await recordRequest(request);
    const { body } = captured;
    const renderProbe = turn === "render";
    const renderOnly = body["_debug_render_only"] === true;
    if (renderProbe !== renderOnly) {
      throw new Error("the physical Ollama script's next turn does not match the chat call: a render probe and a generation are scripted apart");
    }
    if (renderProbe) {
      return Response.json({ ["_debug_info"]: { ["rendered_template"]: "a closed prompt" } });
    }
    recorded.push(captured);
    const done = { model: "m", message: { role: "assistant", content: "" }, done: true, ["done_reason"]: "stop", ["prompt_eval_count"]: 10, ["eval_count"]: 3 };
    if (body["stream"] === true) {
      const lines = [{ model: "m", message: { role: "assistant", content: turn.content }, done: false }, done].map((line) => JSON.stringify(line)).join("\n");
      return Promise.resolve(new Response(`${lines}\n`, { status: 200, headers: { "content-type": "application/x-ndjson" } }));
    }
    return Promise.resolve(Response.json({ ...done, message: { role: "assistant", content: turn.content } }));
  };
  const lifetime = construction.move();
  return { execute, [Symbol.dispose]: () => lifetime.dispose() };
}

test("(11) a Utility preset's Max context 16384 on an unpinned Ollama native row sends num_ctx 16384", async () => {
  const recorded: RecordedRequest[] = [];
  using server = ollamaServer(recorded, ["render", { content: "a summary" }]);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const executor = root.app.runtime.executor;
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: "ollama",
    model: "qwen3.8:27b",
    baseUrl: OLLAMA_URL,
    credentialId: null,
    allowBackground: true,
    declared: { kind: "generation", generation: { reasoning: { mode: "none", enabled: false }, context: { window: 4096 } } },
  });
  const { resolved } = await root.app.runtime.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "summarize",
    connectionId: row.id,
  });
  const connection = resolvedFor(resolved, "summarize");
  expect(connection.capability).toMatchObject({ kind: "generation", generation: { context: { window: 4096, sendsWindow: true, trained: 32_768 } } });
  await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], maxContextTokens: 16_384 });
  expect(recorded[0]?.body["options"]).toMatchObject({ ["num_ctx"]: 16_384 });
});

test("(12) a Utility preset's Max context of 100 on an Ollama native row with no stated trained maximum sends num_ctx at the settable floor", async () => {
  const recorded: RecordedRequest[] = [];
  using server = ollamaServer(recorded, ["render", { content: "a summary" }], null);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const executor = root.app.runtime.executor;
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: "ollama",
    model: "qwen3.8:27b",
    baseUrl: OLLAMA_URL,
    credentialId: null,
    allowBackground: true,
    declared: { kind: "generation", generation: { reasoning: { mode: "none", enabled: false } } },
  });
  const { resolved } = await root.app.runtime.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "summarize",
    connectionId: row.id,
  });
  const connection = resolvedFor(resolved, "summarize");
  // Control: no trained maximum, so the route is not settable and the window is the floor's guess.
  expect(contextLimitSource(requireGenerationRead(connection))).toBe("guessed");
  expect(connection.capability).not.toHaveProperty("generation.context.trained");
  await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], maxContextTokens: 100 });
  expect(recorded[0]?.body["options"]).toMatchObject({ ["num_ctx"]: SETTABLE_WINDOW_FLOOR });
});

test("0525: an item refused as mandatory-reasoning replays alone; an item that already succeeded is never re-sent", async () => {
  const recorded: RecordedRequest[] = [];
  const mandatory = "Reasoning is mandatory for this endpoint and cannot be disabled.";
  using server = openAiServer(
    recorded,
    (body) => {
      const reasoning = body["reasoning"];
      return userTextOf(body).includes("Second item.") && isPlainObject(reasoning) && reasoning["effort"] === "none"
        ? { status: 400, error: mandatory }
        : { content: "done" };
    },
    3,
  );
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const executor = root.app.runtime.executor;
  const result = await executor.summarize({
    signal: new AbortController().signal,
    // Sonnet 5 stays: the case is a model whose row does not state mandatory reasoning, so the router refuses the off.
    connection: await openRouterConnection(root, "summarize", "anthropic/claude-sonnet-5"),
    inputs: [
      { systemPrompt: "Summarize.", userPrompt: "First item." },
      { systemPrompt: "Summarize.", userPrompt: "Second item." },
    ],
    effort: "none",
    maxTokens: 128,
  });
  expect(result.items.map((item) => item.text)).toEqual(["done", "done"]);
  expect(recorded.filter((request) => userTextOf(request.body).includes("First item."))).toHaveLength(1);
});

test("a refusal that only quotes the mandatory-reasoning phrase is not the notice, so nothing replays", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(
    recorded,
    () => ({ status: 400, error: "Invalid request: the field says Reasoning is mandatory for this endpoint, then stops" }),
    1,
  );
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const failure = await root.app.runtime.executor
    .summarize({
      signal: new AbortController().signal,
      connection: await openRouterConnection(root, "summarize", "anthropic/claude-sonnet-5"),
      inputs: [{ systemPrompt: "Summarize.", userPrompt: "First item." }],
      effort: "none",
      maxTokens: 128,
    })
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect(recorded).toHaveLength(1);
});

test("a failed batch carries the items it finished, by input index, so a caller re-sends only the rest", async () => {
  using server = openAiServer([], (body) => (userTextOf(body).includes("Second item.") ? { status: 400, error: "bad item" } : { content: "done" }), 2);
  await using root = await createRuntimeRoot({
    providerFetch: server.execute,
  });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: VLLM_PROVIDER_ID,
    model: "m",
    capability: NO_REASONING,
    baseUrl: LOCAL_URL,
    declaredFeatures: { concurrency: { summarize: 1 } },
  });
  const inputs = ["First item.", "Second item.", "Third item."].map((userPrompt) => ({ systemPrompt: "Summarize.", userPrompt }));
  const failure = await executor.summarize({ signal: new AbortController().signal, connection, inputs }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ProviderError);
  if (!(failure instanceof ProviderError)) {
    throw failure;
  }
  expect(failure.partialItems?.map((item) => item?.text)).toEqual(["done", undefined, undefined]);
});

test("a vLLM side-generation off is the template switch alone: enable_thinking false, never reasoning_effort none beside it", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const executor = root.app.runtime.executor;
  const capability = generationCapability({ reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] } });
  const connection = await wireConnection(root, { task: "summarize", providerId: VLLM_PROVIDER_ID, model: "m", capability, baseUrl: LOCAL_URL });
  await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], effort: "none" });
  const body = recorded[0]?.body ?? {};
  expect(body["chat_template_kwargs"]).toMatchObject({ ["enable_thinking"]: false });
  expect(body).not.toHaveProperty("reasoning_effort");
});

test("an antislop summarize sends its slop list only with the room's names to allow; a call for no room sends none", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}), 2);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const executor = root.app.runtime.executor;
  const connection = await wireConnection(root, {
    task: "summarize",
    providerId: VLLM_PROVIDER_ID,
    model: "m",
    baseUrl: LOCAL_URL,
    declaredFeatures: { antislop: true },
  });
  const names = ["Mary Jane Watson", "Mary", "Jane", "Watson"];
  const preset = { slopList: "rp", slopStrength: 2 } as const;
  await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], slopAllowNames: names, ...preset });
  await executor.summarize({ signal: new AbortController().signal, connection, inputs: [ITEM], ...preset });
  const [room, roomless] = recorded.map((request) => request.body);
  expect(room?.["slop_list"]).toBe("rp");
  expect(room?.["slop_strength"]).toBe(2);
  expect(room?.["slop_allow"]).toEqual(names);
  for (const key of ["slop_list", "slop_strength", "slop_allow"]) {
    expect(roomless).not.toHaveProperty(key);
  }
});
