// Real owned resolution and execution; only raw provider protocols vary by wire.

import { WIRE_CAPTURES_ROUTE, wireCapturesResponseSchema } from "@orb/contracts/debug";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import type { Capability, ChatApi, DeclaredCapability, GenerationCapability, ModelDelta, Task, Wire } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, EMBEDDING_FLOOR, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WIRE, WIRE_DEFS, WIRES } from "@orb/contracts/inference";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatEvent, ChatHistoryMessage, ChatRequest, ChatTool, ProviderExecutor, SentIntent } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import type { ChatId } from "@orb/kit/ids";
import { projectJsonSchema } from "@orb/kit/json-schema";
import type { ControlledTimers, createFrozenClock } from "@orb/testkit/iso";
import { createSeededIds, DEFAULT_EMBED_MODEL, forged } from "@orb/testkit/iso";
import { test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { physicalSdkScenario, seedRecallRoom } from "@orb/testkit/node/composed";
import type { AnthropicStreamEvent, RecordedRequest } from "@orb/testkit/node/helpers";
import { holdsSession, messageEnd, messageStart, textBlock } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";
import type { SseEvent } from "./transport.fixtures.ts";
import { eventResponse, scriptedResponses } from "./transport.fixtures.ts";

const SESSION_ID = "a95fcd1f-a1ca-42db-ac6c-de6b1f01091d";

/** The one user line and the system prompt every chat arm sends: the inputs a parity claim about the request reads back. */
const CONFORMANCE_PROMPT = "Say something.";

const CONFORMANCE_SYSTEM_PROMPT = "You are a conformance fixture.";

export const CONTEXT_WINDOW = 200_000;

export const MAX_OUTPUT_TOKENS = 8192;

const PRICING = { inputPerMTok: 3, outputPerMTok: 15 };

const EMBED_DIMS = 1024;

const ids = createSeededIds();

export const CONFORMANCE_TASKS = ["chat", "structured", "embed"] as const satisfies readonly Task[];

// The door names the request union and the executor, so a wire's request and a task's request are read off them.
type EmbedRequest = Parameters<ProviderExecutor["embed"]>[0];
type StructuredRequest = Parameters<ProviderExecutor["structured"]>[0];
type ConformanceTask = (typeof CONFORMANCE_TASKS)[number];

const SKIP_REASONS = ["unserved", "no-driver"] as const;

type SkipReason = (typeof SKIP_REASONS)[number];

export const CONFORMANCE_WIRES = WIRES;

/** One chat protocol on one wire. The chat cells run per route, so every api a wire speaks meets the same
 *  rulings, not only the wire's first. */
export interface ChatRoute {
  readonly wire: Wire;
  readonly api: ChatApi;
}

export const CONFORMANCE_CHAT_ROUTES: readonly ChatRoute[] = WIRES.flatMap((wire) => WIRE_DEFS[wire].apis.map((api) => ({ wire, api })));

/** A bare wire names its first api, the route every wire-keyed caller drove before routes existed. */
function routeOf(cell: Wire | ChatRoute): ChatRoute {
  if (typeof cell !== "string") {
    return cell;
  }
  const [api] = WIRE_DEFS[cell].apis;
  if (api === undefined) {
    throw new Error(`conformance: the "${cell}" wire speaks no chat api`);
  }
  return { wire: cell, api };
}

/** The cell label: the bare wire for its first api, `wire/api` for every other. */
function routeLabel(route: ChatRoute): string {
  return route.api === routeOf(route.wire).api ? route.wire : `${route.wire}/${route.api}`;
}

// The shipped row each cell runs on: the protocol's own service where one ships it, so a router that also serves a
// protocol never takes over that protocol's cells. A bare wire runs on its reference row.
const API_ROWS: Readonly<Record<ChatApi, string>> = {
  "chat-completions": OPENROUTER_PROVIDER_ID,
  responses: OPENAI_PROVIDER_ID,
  "anthropic-messages": "anthropic",
  "google-generative-ai": "google",
  "agent-sdk": "claude-sub",
};
const WIRE_ROWS: Readonly<Record<Wire, string>> = {
  "openai-compat": OPENROUTER_PROVIDER_ID,
  "anthropic-messages": "anthropic",
  "google-generative-ai": "google",
  "agent-sdk": "claude-sub",
  "local-light": "local-light",
};

function providerRowFor(wire: Wire, api?: ChatApi): (typeof BUILTIN_PROVIDERS)[number] {
  const id = api === undefined ? WIRE_ROWS[wire] : API_ROWS[api];
  const row = BUILTIN_PROVIDERS.find(
    (provider) => provider.id === id && provider.routes.some((route) => route.wire === wire && (api === undefined || route.apis.includes(api))),
  );
  if (row === undefined) {
    throw new Error(`conformance: no built-in provider row for the "${wire}" wire${api === undefined ? "" : ` and the "${api}" api`}`);
  }
  return row;
}

function providerForWire(wire: Wire): string {
  return providerRowFor(wire).id;
}

export function meteredFor(route: ChatRoute): boolean {
  return providerRowFor(route.wire, route.api).metered;
}

function servesConformanceTask(wire: Wire, task: ConformanceTask): boolean {
  return WIRE_DEFS[wire].serves.includes(task);
}

export interface ChatScript {
  readonly deltas: readonly string[];
  /** The wire's RAW stop word on the terminal frame, or `null` to OMIT the terminal frame entirely — the
   *  TRUNCATION control: a stream that simply ends must fail closed, never commit an empty reply. */
  readonly stop: string | null;
  /** The WHOLE prompt: uncached input plus the cache read and write below. Each rendering spells it in the
   *  wire's own grammar (Anthropic's `input_tokens` is the uncached part only). */
  readonly tokensIn: number;
  readonly tokensOut: number;
  /** A cost figure on the wire's own accounting channel, where it has one. */
  readonly costUsd?: number | undefined;
  /** A billed cost on a Responses or Messages usage frame, which only a router (OpenRouter) writes there. */
  readonly routerCostUsd?: number | undefined;
  /** Prompt tokens served from the cache, a part of `tokensIn`. */
  readonly cacheRead?: number | undefined;
  /** GenerateContent's per-modality prompt counts (`promptTokensDetails`), in the wire's own upper-case words. */
  readonly promptModalities?: readonly { readonly modality: string; readonly tokenCount: number }[] | undefined;
  /** GenerateContent's per-modality cache-read counts (`cacheTokensDetails`), a part of `promptModalities`. */
  readonly cacheModalities?: readonly { readonly modality: string; readonly tokenCount: number }[] | undefined;
  /** The agent-sdk runtime's own report of its window and output cap, which a case sets apart from the capability's. */
  readonly runtime?: { readonly contextWindow: number; readonly maxOutputTokens: number } | undefined;
  /** The model id the server reports serving, on the wire's own identity field; absent: the wire's fixed id. */
  readonly servedModel?: string | undefined;
}

function uncachedInput(script: ChatScript): number {
  return script.tokensIn - (script.cacheRead ?? 0);
}

const SCRIPTED_MODEL = "m";

function openAiChunk(script: ChatScript, choice: Record<string, unknown>, usage?: Record<string, unknown>): SseEvent {
  return {
    event: "",
    data: {
      id: "gen-conformance",
      object: "chat.completion.chunk",
      created: 1,
      model: script.servedModel ?? SCRIPTED_MODEL,
      choices: [choice],
      ...(usage !== undefined ? { usage } : {}),
    },
  };
}

function openAiCompatScript(script: ChatScript): SseEvent[] {
  const out = script.deltas.map((text, index) =>
    openAiChunk(script, { index: 0, delta: index === 0 ? { role: "assistant", content: text } : { content: text }, ["finish_reason"]: null }),
  );
  if (script.stop === null) {
    return out;
  }
  out.push(
    openAiChunk(
      script,
      { index: 0, delta: {}, ["finish_reason"]: script.stop },
      {
        ["prompt_tokens"]: script.tokensIn,
        ["completion_tokens"]: script.tokensOut,
        ["total_tokens"]: script.tokensIn + script.tokensOut,
        ...(script.cacheRead !== undefined ? { ["prompt_tokens_details"]: { ["cached_tokens"]: script.cacheRead } } : {}),
        ...(script.costUsd !== undefined ? { cost: script.costUsd } : {}),
      },
    ),
  );
  return out;
}

function anthropicScript(script: ChatScript): AnthropicStreamEvent[] {
  const out = [
    messageStart(script.servedModel ?? SCRIPTED_MODEL, { input: uncachedInput(script), cacheRead: script.cacheRead ?? 0 }),
    ...textBlock(0, ...script.deltas),
  ];
  return script.stop === null
    ? out
    : [
        ...out,
        ...messageEnd({
          stopReason: script.stop,
          outputTokens: script.tokensOut,
          ...(script.routerCostUsd === undefined ? {} : { costUsd: script.routerCostUsd }),
        }),
      ];
}

function googleScript(script: ChatScript): SseEvent[] {
  const identity = script.servedModel === undefined ? {} : { modelVersion: script.servedModel };
  const events: SseEvent[] = script.deltas.map((text) => ({
    event: "",
    data: { ...identity, candidates: [{ content: { role: "model", parts: [{ text }] } }] },
  }));
  if (script.stop !== null) {
    events.push({
      event: "",
      data: {
        ...identity,
        candidates: [{ content: { role: "model", parts: [] }, finishReason: script.stop === "stop" ? "STOP" : script.stop }],
        usageMetadata: {
          promptTokenCount: script.tokensIn,
          candidatesTokenCount: script.tokensOut,
          totalTokenCount: script.tokensIn + script.tokensOut,
          cachedContentTokenCount: script.cacheRead ?? 0,
          ...(script.promptModalities === undefined ? {} : { promptTokensDetails: script.promptModalities }),
          ...(script.cacheModalities === undefined ? {} : { cacheTokensDetails: script.cacheModalities }),
        },
      },
    });
  }
  return events;
}

function responsesFrame(type: string, payload: Record<string, unknown>): SseEvent {
  return { event: type, data: { type, ...payload } };
}

/** The `/responses` stream: `stop` is the protocol's `incomplete_details.reason`, and its normal finish
 *  (`"stop"` here) is a `response.completed` frame that carries no reason at all. */
function responsesScript(script: ChatScript): SseEvent[] {
  const response = { id: "resp-conformance", ["created_at"]: 1, model: script.servedModel ?? SCRIPTED_MODEL };
  const out = [
    responsesFrame("response.created", { response }),
    responsesFrame("response.output_item.added", { ["output_index"]: 0, item: { type: "message", id: "msg-1" } }),
    ...script.deltas.map((delta) => responsesFrame("response.output_text.delta", { ["item_id"]: "msg-1", ["output_index"]: 0, delta })),
  ];
  if (script.stop === null) {
    return out;
  }
  const text = script.deltas.join("");
  const usage = {
    ["input_tokens"]: script.tokensIn,
    ["output_tokens"]: script.tokensOut,
    ...(script.cacheRead !== undefined ? { ["input_tokens_details"]: { ["cached_tokens"]: script.cacheRead } } : {}),
    ...(script.routerCostUsd !== undefined ? { cost: script.routerCostUsd } : {}),
  };
  const terminal =
    script.stop === "stop"
      ? responsesFrame("response.completed", { response: { ...response, status: "completed", usage } })
      : responsesFrame("response.incomplete", { response: { ...response, status: "incomplete", ["incomplete_details"]: { reason: script.stop }, usage } });
  return [
    ...out,
    responsesFrame("response.output_item.done", { ["output_index"]: 0, item: { type: "message", id: "msg-1", content: [{ type: "output_text", text }] } }),
    terminal,
  ];
}

export function hostedScript(route: ChatRoute, script: ChatScript): SseEvent[] {
  if (route.api === "responses") {
    return responsesScript(script);
  }
  if (route.wire === WIRE.googleGenerativeAi) {
    return googleScript(script);
  }
  return route.wire === WIRE.anthropicMessages
    ? anthropicScript(script).map((event) => ({ event: event.type, data: { ...event } }))
    : openAiCompatScript(script);
}

function agentSdkFrames(script: ChatScript, requested: string): Record<string, unknown>[] {
  // The runtime names the model it resolved on its init frame and bills that one, so a reported id stays one model.
  const model = script.servedModel ?? requested;
  const frames: Record<string, unknown>[] = [
    { type: "system", subtype: "init", ["session_id"]: SESSION_ID, apiKeySource: "none", model },
    ...script.deltas.map((text) => ({
      type: "stream_event",
      ["session_id"]: SESSION_ID,
      event: { type: "content_block_delta", delta: { type: "text_delta", text } },
    })),
    {
      type: "assistant",
      ["session_id"]: SESSION_ID,
      message: { content: script.deltas.map((text) => ({ type: "text", text })), ["stop_reason"]: script.stop },
    },
  ];
  if (script.stop === null) {
    return frames;
  }
  const costUSD = script.costUsd ?? 0;
  frames.push({
    type: "result",
    subtype: "success",
    ["session_id"]: SESSION_ID,
    ["is_error"]: false,
    ["num_turns"]: 1,
    ["duration_api_ms"]: 5,
    ["ttft_ms"]: 1,
    ["total_cost_usd"]: costUSD,
    ["stop_reason"]: script.stop,
    ["terminal_reason"]: "completed",
    errors: [],
    ["permission_denials"]: [],
    usage: { ["input_tokens"]: uncachedInput(script), ["cache_read_input_tokens"]: script.cacheRead ?? 0, ["output_tokens"]: script.tokensOut },
    modelUsage: {
      [model]: {
        inputTokens: uncachedInput(script),
        outputTokens: script.tokensOut,
        cacheReadInputTokens: script.cacheRead ?? 0,
        cacheCreationInputTokens: 0,
        costUSD,
        webSearchRequests: 0,
        contextWindow: script.runtime?.contextWindow ?? CONTEXT_WINDOW,
        maxOutputTokens: script.runtime?.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
      },
    },
  });
  return frames;
}

export function skipReasonFor(wire: Wire, task: ConformanceTask): SkipReason | null {
  if (!servesConformanceTask(wire, task)) {
    return "unserved";
  }
  return hasDriver(wire, task) ? null : "no-driver";
}

export function hasDriver(wire: Wire, task: ConformanceTask): boolean {
  if (task === "chat" || task === "structured") {
    return wire === WIRE.openaiCompat || wire === WIRE.anthropicMessages || wire === WIRE.googleGenerativeAi || wire === WIRE.agentSdk;
  }
  return wire === WIRE.localLight || wire === WIRE.openaiCompat || wire === WIRE.googleGenerativeAi;
}

export function chatCapability(overrides: Partial<GenerationCapability> = {}): Capability {
  return generationCapability({
    context: { window: CONTEXT_WINDOW },
    output: { maxTokens: { min: 1, max: MAX_OUTPUT_TOKENS }, structured: ["schema"], modalities: ["text"] },
    ...overrides,
  });
}

export function modelForWire(wire: Wire): string {
  // Opus 4.5 stays: the walk needs a Claude row that carries every sampler beside a thinking budget; Opus 5.5 states only stop.
  return wire === WIRE.anthropicMessages ? "claude-opus-4-5-20251101" : "conformance-model-1";
}

export interface ChatArmResult {
  /** The room the turn ran in, which keys its session where a route sends one. */
  readonly chatId: ChatId;
  readonly deltas: readonly string[];
  /** Every delta verbatim: the provider-level chunk, which names no room. */
  readonly rawDeltas: readonly ModelDelta[];
  readonly events: readonly ChatEvent[];
  readonly captured: readonly Record<string, unknown>[];
  readonly turn: Awaited<ReturnType<ProviderExecutor["runChatTurn"]>>;
  /** The root ring's log lines at turn end — the `provider.*` receipts ride them at debug level. */
  readonly receipts: readonly string[];
}

export interface ChatArmOptions {
  readonly script: ChatScript;
  readonly signal?: AbortSignal | undefined;
  readonly params?: SentIntent | undefined;
  readonly capability?: Capability | undefined;
  /** The row's declared capability as written, for a leaf only `null` clears (a curated row's tools block); wins over `capability`. */
  readonly declared?: DeclaredCapability | undefined;
  /** Give the connection row shipped pricing, so the `estimated` cost arm has an input. */
  readonly pricing?: boolean | undefined;
  /** A request whose typed chat id is removed immediately before the executor call, as an untyped consumer would:
   *  delta delivery is a plain sink, so every delta still arrives and none of them names a room. */
  readonly omitChatIdAtRuntime?: true | undefined;
  /** Tools the agent-sdk turn carries (its terminal-tool channel). Ignored on the hosted wires. */
  readonly terminalTools?: readonly ChatTool[] | undefined;
  /** Tools a hosted wire's turn carries. Separate from `terminalTools` because the agent-sdk takes the other channel;
   *  a tool that states `inputExamples` is what 4688's register entry drives. */
  readonly tools?: readonly ChatTool[] | undefined;
  /** The structured payload a hosted wire's turn asks for. Ignored on the agent-sdk. */
  readonly responseFormat?: ResponseFormat | undefined;
  /** The history a hosted wire's turn carries; absent: the one conformance prompt row. Ignored on the agent-sdk. */
  readonly history?: readonly ChatHistoryMessage[] | undefined;
  /** The authored chain of thought (`prefillReasoning`): the seed the model continues FROM. Rides only a wire
   *  that stamps a continue row; every other route must announce the drop. */
  readonly prefillReasoning?: string | undefined;
  /** Hosted wires only: replies sent before the scripted stream (a refused attempt the turn retries). */
  readonly refusals?: readonly (() => Response)[] | undefined;
  /** Hosted wires only: the root's timers, so a case can observe and fire the retry's wait. */
  readonly timers?: ControlledTimers | undefined;
  /** Hosted wires only: the root's clock, so a case can run its turn on a stated date. */
  readonly clock?: ReturnType<typeof createFrozenClock> | undefined;
  /** The connection's idle window, so a case can tell it apart from the retry's wait. */
  readonly requestTimeoutMs?: number | undefined;
  /** The built-in row the turn runs on; absent ⇒ the wire's first row. */
  readonly providerId?: string | undefined;
  /** The model id the connection names; absent ⇒ the wire's conformance model. A case about one model's own facts names it. */
  readonly model?: string | undefined;
  /** Each event the instant the runner raises it, ahead of the turn's settle: `events` on the result only holds them after. */
  readonly onEvent?: ((event: ChatEvent) => void) | undefined;
}

interface ChatEventSink {
  readonly chatId: ChatId;
  readonly deltas: string[];
  readonly rawDeltas: ModelDelta[];
  readonly events: ChatEvent[];
}

function declaredOf(options: Pick<ChatArmOptions, "declared">): { readonly declared?: DeclaredCapability } {
  return options.declared === undefined ? {} : { declared: options.declared };
}

function historyOf(options: Pick<ChatArmOptions, "history">): readonly ChatHistoryMessage[] {
  return options.history ?? [{ role: "user", content: [{ type: "text", text: CONFORMANCE_PROMPT }] }];
}

/** What a hosted wire's turn carries beside the shared request: its history, tools and structured payload. */
function hostedOf(options: Pick<ChatArmOptions, "history" | "tools" | "responseFormat">): {
  readonly history: readonly ChatHistoryMessage[];
  readonly tools?: readonly ChatTool[];
  readonly responseFormat?: ResponseFormat;
} {
  return {
    history: historyOf(options),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    ...(options.responseFormat === undefined ? {} : { responseFormat: options.responseFormat }),
  };
}

async function chatRequestFor(root: ServerTestHarness, route: ChatRoute, options: ChatArmOptions, sink: ChatEventSink): Promise<ChatRequest> {
  const { wire, api } = route;
  const capability = options.capability ?? chatCapability();
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: options.providerId ?? providerRowFor(wire, api).id,
    model: options.model ?? modelForWire(wire),
    api,
    capability,
    ...declaredOf(options),
    declaredFeatures: {
      ...(options.pricing === true ? { pricing: PRICING } : {}),
      ...(options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: options.requestTimeoutMs }),
    },
  });
  const common = {
    params: options.params ?? {},
    systemPrompt: { static: CONFORMANCE_SYSTEM_PROMPT, dynamic: "" },
    chatId: sink.chatId,
    onDelta: (event: ModelDelta): void => {
      sink.rawDeltas.push(event);
      if (event.kind === "text") {
        sink.deltas.push(event.text);
      }
    },
    onEvent: (event: ChatEvent): void => {
      sink.events.push(event);
      options.onEvent?.(event);
    },
    signal: options.signal ?? new AbortController().signal,
    ...(options.prefillReasoning === undefined ? {} : { prefillReasoning: options.prefillReasoning }),
  };
  // The connection's protocol picks the arm, as the product's own request projection does.
  if (holdsSession(connection)) {
    return {
      ...common,
      connection,
      prompt: CONFORMANCE_PROMPT,
      ...(options.terminalTools !== undefined ? { terminalTools: options.terminalTools } : {}),
    };
  }
  return { ...common, connection, ...hostedOf(options) };
}

export function conformanceRoot(options: Parameters<typeof createRuntimeRoot>[0] = {}): Promise<ServerTestHarness> {
  return createRuntimeRoot({
    ids,
    // The first authed request (the wire-capture read) would seed the default cards and personas in the background and
    // the root would wait for that at disposal: roughly half a second per turn, for content no provider case reads.
    env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner", ["SEED_CONTENT"]: "off" },
    physicalPeer: () => "127.0.0.1",
    wireCapture: true,
    // The `provider.*` receipts ride the ring at debug level; the suites reading `receipts` need them held.
    logLevel: "debug",
    ...options,
  });
}

/** One chat turn on a route; a bare wire drives its first api. */
export async function driveChat(cell: Wire | ChatRoute, options: ChatArmOptions): Promise<ChatArmResult> {
  const route = routeOf(cell);
  const { wire } = route;
  const model = modelForWire(wire);
  using plans = new DisposableStack();
  await using root = await conformanceRoot(
    wire === WIRE.agentSdk
      ? { sdkSpawn: physicalSdkScenario({ frames: agentSdkFrames(options.script, model) }).spawn }
      : {
          providerFetch: plans.use(
            scriptedResponses(options.signal?.aborted === true ? [] : [...(options.refusals ?? []), () => eventResponse(hostedScript(route, options.script))]),
          ).execute,
          ...(options.timers === undefined ? {} : { timers: options.timers }),
          ...(options.clock === undefined ? {} : { clock: options.clock }),
        },
  );
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const sink: ChatEventSink = { chatId, deltas: [], rawDeltas: [], events: [] };
  const request = await chatRequestFor(root, route, options, sink);
  const executor = root.app.runtime.executor;
  const turn =
    options.omitChatIdAtRuntime === true
      ? forged<Awaited<ReturnType<typeof executor.runChatTurn>>>(
          await Reflect.apply(Reflect.get(executor, "runChatTurn"), executor, [
            // Deliberately bypass the compile-time contract to prove each backend's runtime backstop. Reflect
            // keeps the malformed value untyped instead of laundering it through a `ChatRequest` assertion.
            (({ chatId: _chatId, ...withoutChatId }): object => withoutChatId)(request),
          ]),
        )
      : await executor.runChatTurn(request);
  const response = await root.http.request(`${WIRE_CAPTURES_ROUTE}?chatId=${chatId}`);
  if (response.status !== 200) {
    throw new Error(`the real root's wire-capture door refused its operator: ${response.status}`);
  }
  const capture = wireCapturesResponseSchema.parse(await response.json());
  if (!capture.enabled) {
    throw new Error("the real root's wire capture was not installed");
  }
  return {
    chatId,
    deltas: sink.deltas,
    rawDeltas: sink.rawDeltas,
    events: sink.events,
    captured: capture.captures.map((entry) => entry.body),
    turn,
    receipts: root.observability.logLines(1000),
  };
}

/** One hosted chat turn whose only scripted reply is `refusal`: the failure it settles with and every request it sent. A
 *  retry spends a reply the plan does not hold, so the plan refuses it and fails at disposal. A vLLM row asks its sleep
 *  probe before the turn, so `asksSleep` answers the probe awake ahead of the refusal. A refusal the turn retries answers
 *  each of its `attempts`. */
export async function driveRefusedChat(
  route: ChatRoute,
  options: Pick<ChatArmOptions, "providerId" | "model" | "tools" | "params" | "capability" | "timers" | "requestTimeoutMs"> & {
    readonly refusal: () => Response;
    readonly asksSleep?: true;
    readonly attempts?: number;
  },
): Promise<{ readonly error: ProviderError | null; readonly sent: readonly RecordedRequest[]; readonly receipts: readonly string[] }> {
  const sent: RecordedRequest[] = [];
  const refusals = Array.from({ length: options.attempts ?? 1 }, () => options.refusal);
  const replies = options.asksSleep === true ? [(): Response => Response.json({ ["is_sleeping"]: false }), ...refusals] : refusals;
  using plans = new DisposableStack();
  await using root = await conformanceRoot({
    providerFetch: plans.use(scriptedResponses(replies, sent)).execute,
    ...(options.timers === undefined ? {} : { timers: options.timers }),
  });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const sink: ChatEventSink = { chatId, deltas: [], rawDeltas: [], events: [] };
  const request = await chatRequestFor(root, route, { script: { deltas: [], stop: "stop", tokensIn: 0, tokensOut: 0 }, ...options }, sink);
  const { error } = await settledProviderError(() => root.app.runtime.executor.runChatTurn(request));
  return { error, sent, receipts: root.observability.logLines(1000) };
}

const reasonAsError = (reason: unknown): Error => (reason instanceof Error ? reason : new Error(String(reason)));

/** One hosted chat turn whose request never answers: `reason` aborts it once the request is on the wire, and a request the
 *  turn sends after that fails at once, so a retried abort settles as an error and never hangs. */
export async function driveInFlightAbort(
  route: ChatRoute,
  reason: unknown,
): Promise<{ readonly error: ProviderError | null; readonly value: unknown; readonly requests: number }> {
  let requests = 0;
  const onWire = Promise.withResolvers<void>();
  const providerFetch: typeof fetch = (input, init) => {
    const { signal } = new Request(input, init);
    requests += 1;
    if (requests > 1) {
      return Promise.reject(new Error("the aborted turn sent a second request"));
    }
    onWire.resolve();
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(reasonAsError(signal.reason)), { once: true });
    });
  };
  await using root = await conformanceRoot({ providerFetch });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const sink: ChatEventSink = { chatId, deltas: [], rawDeltas: [], events: [] };
  const controller = new AbortController();
  const request = await chatRequestFor(root, route, { script: { deltas: [], stop: "stop", tokensIn: 0, tokensOut: 0 }, signal: controller.signal }, sink);
  const settled = settledProviderError(() => root.app.runtime.executor.runChatTurn(request));
  await onWire.promise;
  controller.abort(reason);
  return { ...(await settled), requests };
}

/** What one caller-built turn put on the wire: the provider requests (hosted routes), the root's wire captures, and the
 *  turn itself. */
export interface RouteTurn {
  readonly sent: readonly RecordedRequest[];
  readonly captured: readonly Record<string, unknown>[];
  readonly turn: Awaited<ReturnType<ProviderExecutor["runChatTurn"]>>;
}

/** One turn of a request the caller builds on the root, against the route's scripted reply. A structured agent-sdk turn
 *  states the runtime's `structured_output`. */
export async function driveRouteTurn(
  route: ChatRoute,
  script: ChatScript & { readonly structuredOutput?: unknown },
  build: (root: ServerTestHarness, chatId: ChatId) => Promise<ChatRequest>,
): Promise<RouteTurn> {
  const sent: RecordedRequest[] = [];
  const model = modelForWire(route.wire);
  using plans = new DisposableStack();
  await using root = await conformanceRoot(
    route.wire === WIRE.agentSdk
      ? {
          sdkSpawn: physicalSdkScenario({
            frames: script.structuredOutput === undefined ? agentSdkFrames(script, model) : agentSdkStructuredFrames(model, script.structuredOutput),
          }).spawn,
        }
      : { providerFetch: plans.use(scriptedResponses([() => eventResponse(hostedScript(route, script))], sent)).execute },
  );
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const turn = await root.app.runtime.executor.runChatTurn(await build(root, chatId));
  const response = await root.http.request(`${WIRE_CAPTURES_ROUTE}?chatId=${chatId}`);
  if (response.status !== 200) {
    throw new Error(`the real root's wire-capture door refused its operator: ${response.status}`);
  }
  return { sent, captured: wireCapturesResponseSchema.parse(await response.json()).captures.map((entry) => entry.body), turn };
}

export const CONFORMANCE_RESPONSE_FORMAT: ResponseFormat = {
  name: "conformance_answer",
  description: "Record the conformance answer.",
  schema: projectJsonSchema(z.object({ answer: z.string() })),
};

const TRUNCATED_JSON_EVENT = 'data: {"choices": \n\n';

function agentSdkStructuredFrames(model: string, structuredOutput: unknown): Record<string, unknown>[] {
  return [
    { type: "system", subtype: "init", ["session_id"]: SESSION_ID, apiKeySource: "none", model },
    { type: "assistant", ["session_id"]: SESSION_ID, message: { content: [{ type: "text", text: "" }], ["stop_reason"]: "end_turn" } },
    {
      type: "result",
      subtype: "success",
      ["session_id"]: SESSION_ID,
      ["is_error"]: false,
      ["num_turns"]: 1,
      ["duration_api_ms"]: 5,
      ["terminal_reason"]: "completed",
      errors: [],
      ["permission_denials"]: [],
      ["total_cost_usd"]: 0,
      usage: { ["input_tokens"]: 1, ["output_tokens"]: 1 },
      modelUsage: {},
      ...(structuredOutput === undefined ? {} : { ["structured_output"]: structuredOutput }),
    },
  ];
}

/** A structured turn whose hosted reply is `events`, a stream the SDK cannot parse: the truncated event unless a case
 *  states its own bytes. */
export async function driveStructuredMalformed(wire: Wire, events: string = TRUNCATED_JSON_EVENT): Promise<unknown> {
  const model = modelForWire(wire);
  using plans = new DisposableStack();
  await using root = await conformanceRoot(
    wire === WIRE.agentSdk
      ? { sdkSpawn: physicalSdkScenario({ frames: agentSdkStructuredFrames(model, undefined) }).spawn }
      : {
          // The local-light wire serves no structured task, so the resolve refuses before any request exists.
          providerFetch:
            wire === WIRE.localLight
              ? (): Promise<Response> => Promise.reject(new Error("the refused structured task must not reach the network"))
              : plans.use(scriptedResponses([() => new Response(events, { status: 200, headers: { "content-type": "text/event-stream" } })])).execute,
        },
  );
  const request: StructuredRequest = {
    connection: await wireConnection(root, {
      task: "structured",
      providerId: providerForWire(wire),
      model: wire === WIRE.localLight ? DEFAULT_EMBED_MODEL : model,
      ...(wire === WIRE.localLight ? {} : { capability: chatCapability() }),
    }),
    inputs: [{ systemPrompt: "Answer in JSON.", userPrompt: "What is the answer?" }],
    responseFormat: CONFORMANCE_RESPONSE_FORMAT,
    signal: new AbortController().signal,
  };
  return await root.app.runtime.executor.structured(request);
}

function embeddingsBody(dims: number): string {
  return JSON.stringify({
    object: "list",
    data: [{ object: "embedding", index: 0, embedding: Array.from({ length: dims }, (_value, i) => ((i % 7) + 1) / 10) }],
    model: "conformance-embed-1",
    usage: { ["prompt_tokens"]: 3, ["total_tokens"]: 3 },
  });
}

async function driveEmbed(wire: Wire, signal?: AbortSignal): Promise<unknown> {
  using plans = new DisposableStack();
  await using root = await conformanceRoot(
    wire === WIRE.localLight
      ? {}
      : {
          providerFetch: plans.use(
            scriptedResponses([
              () =>
                new Response(
                  wire === WIRE.googleGenerativeAi ? JSON.stringify({ embedding: { values: new Array(EMBED_DIMS).fill(1) } }) : embeddingsBody(EMBED_DIMS),
                  { headers: { "content-type": "application/json" } },
                ),
            ]),
          ).execute,
        },
  );
  const request: EmbedRequest = {
    connection: await wireConnection(root, {
      task: "embed",
      providerId: providerForWire(wire),
      model: wire === WIRE.localLight ? DEFAULT_EMBED_MODEL : "text-embedding-conformance",
      ...(wire === WIRE.localLight
        ? {}
        : { capability: { kind: "embedding" as const, embedding: { ...EMBEDDING_FLOOR, dims: EMBED_DIMS, input: ["text" as const] } } }),
    }),
    input: ["conformance"],
    signal: signal ?? new AbortController().signal,
  };
  return await root.app.runtime.executor.embed(request);
}

export async function settledProviderError(call: () => Promise<unknown>): Promise<{ readonly error: ProviderError | null; readonly value: unknown }> {
  try {
    return { error: null, value: await call() };
  } catch (thrown) {
    if (thrown instanceof ProviderError) {
      return { error: thrown, value: undefined };
    }
    throw thrown;
  }
}

export function warningCodesOf(events: readonly ChatEvent[]): string[] {
  return events.flatMap((event) => (event.kind === "warning" ? [event.code] : []));
}

export function cellTest(cell: Wire | ChatRoute, task: ConformanceTask, title: string, body: () => Promise<void>): void {
  const wire = typeof cell === "string" ? cell : cell.wire;
  const label = typeof cell === "string" ? cell : routeLabel(cell);
  const skip = skipReasonFor(wire, task);
  if (skip === "no-driver") {
    throw new Error(`conformance: the served ${label}/${task} cell has no physical driver`);
  }
  const name = skip === null ? `${label} — ${title}` : `${label} — ${title} [SKIPPED: ${skip}]`;
  test.skipIf(skip === "unserved")(name, body);
}

export function cancellationTaskFor(wire: Wire): ConformanceTask {
  const task = CONFORMANCE_TASKS.find((candidate) => skipReasonFor(wire, candidate) === null);
  if (task === undefined) {
    throw new Error(`conformance: the "${wire}" wire has no drivable task — cancellation binds every wire`);
  }
  return task;
}

export function driveCancellable(wire: Wire, signal: AbortSignal): Promise<unknown> {
  const task = cancellationTaskFor(wire);
  if (task === "embed") {
    return driveEmbed(wire, signal);
  }
  const stop = wire === WIRE.anthropicMessages ? "end_turn" : "stop";
  return driveChat(wire, { script: { deltas: ["hello"], stop, tokensIn: 1, tokensOut: 1 }, signal });
}
