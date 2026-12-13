// An `auto` connection's chat route is chosen per turn: the executor composes the turn on each route the row offers, in
// row order, and sends it on a route that carries it whole, the model's native api first
// (`tests/inference/route/native-wire-route.int.test.ts` owns that ranking), else on the first that yields a plan. Each case runs a shipped multi-route row through the real
// resolver and the real executor, and reads which endpoint the turn reached; the other endpoint is unscripted, so a turn
// sent there fails the case. A pinned connection and a one-route row are never moved; a pin's refusal says whether
// auto would carry the turn, and a pin that sent with a fallback names the route auto would send it on whole.
// @subject packages/inference/src/route/select.ts

import type { ChatApi, ConflictRowId, DeclaredCapability, ProviderDefInput, ProviderId } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  DIALECT,
  declaredCapabilitySchema,
  EFFORT_SPELLING,
  OPENAI_PROVIDER_ID,
  providerIdSchema,
  VLLM_PROVIDER_ID,
  WARNING_CODE,
  WIRE,
} from "@orb/contracts/inference";
import { INTENT_EFFORT_LEVELS } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ChatRequest, ChatResult, ChatTool, Resolved, SentIntent } from "@orb/inference";
import { ProviderError, statedOnConnection } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiResponsesServer, openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import type { ConflictRow } from "#inference/contract/compose.ts";
import { statedSentOnConnection } from "#inference/contract/resolved.ts";
import { CONFLICT_ROWS } from "#inference/plan/compose.ts";
import { routedChatRequest } from "#inference/route/select.ts";
import { EFFORT_REASONING, forcedRoundOn, PREFILL_TURNS } from "../plan/plan.fixtures.ts";
import { createRuntimeRoot, generationCapability, RUNTIME_ENDPOINT, wireConnection } from "../roles/runtime.fixtures.ts";

const REASONING_FORBIDS_TOOLS = requireRow("reasoning-forbids-tools");

function requireRow(id: ConflictRowId): ConflictRow {
  const row = CONFLICT_ROWS.find((candidate) => candidate.id === id);
  if (row === undefined) {
    throw new Error(`no conflict row ${id}`);
  }
  return row;
}

const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
const DEEPSEEK: ProviderId = providerIdSchema.parse("deepseek");
const VLLM: ProviderId = providerIdSchema.parse(VLLM_PROVIDER_ID);

/** The two protocols the shipped multi-route rows offer, and the path each answers on. */
const OFFERED_APIS = ["chat-completions", "responses"] as const satisfies readonly ChatApi[];
type OfferedApi = (typeof OFFERED_APIS)[number];
const ENDPOINT_PATH: { readonly [A in OfferedApi]: string } = { "chat-completions": "/chat/completions", responses: "/responses" };

/** A model whose facts come from the curated cells alone: the row states only its kind. */
const STATED_KIND_ONLY: DeclaredCapability = declaredCapabilitySchema.parse({ kind: "generation", server: { detectServer: false } });

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Look it up." }] };
const ASSISTANT_OPENING: ChatHistoryMessage = { role: "assistant", content: [{ type: "text", text: "The answer is" }] };
const LOOKUP: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look up a fact",
  inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
};

interface Shape {
  readonly params?: SentIntent;
  readonly tools?: readonly ChatTool[];
  readonly endsOnAssistant?: boolean;
}

interface Row {
  readonly providerId: ProviderId;
  readonly model: string;
  readonly declared?: DeclaredCapability;
  readonly api?: ChatApi | "auto";
}

interface Sent {
  readonly api: OfferedApi;
  /** The path the turn reached, which tells two routes of one api apart by the path each states. */
  readonly path: string;
  readonly connection: Resolved<"chat">;
  readonly turn: ChatResult;
}

/** The api a recorded request reached, read off its path. */
function reachedApi(url: string): OfferedApi | undefined {
  const { pathname } = new URL(url);
  return OFFERED_APIS.find((api) => pathname.endsWith(ENDPOINT_PATH[api]));
}

/** One turn against an endpoint scripted for `expected` only; a turn sent to the other protocol finds nothing there. */
async function send(row: Row, shape: Shape, expected: OfferedApi): Promise<Sent> {
  const recorded: RecordedRequest[] = [];
  if (expected === "responses") {
    using server = openAiResponsesServer(recorded, () => ({ kind: "text", text: "Found it." }));
    return await sendThrough({ execute: server.execute, recorded, expected }, row, shape);
  }
  using server = openAiServer(recorded, () => ({ content: "Found it." }));
  return await sendThrough({ execute: server.execute, recorded, expected }, row, shape);
}

async function sendThrough(
  { execute, recorded, expected }: { readonly execute: typeof fetch; readonly recorded: readonly RecordedRequest[]; readonly expected: OfferedApi },
  row: Row,
  shape: Shape,
): Promise<Sent> {
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (reachedApi(request.url) !== expected) {
      throw new Error(`the turn reached ${request.url}, where the case expected ${ENDPOINT_PATH[expected]}`);
    }
    return await execute(request);
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: row.providerId,
    model: row.model,
    api: row.api ?? "auto",
    ...(row.declared === undefined ? { declared: STATED_KIND_ONLY } : { declared: row.declared }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: shape.params ?? {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: shape.endsOnAssistant === true ? [USER_LINE, ASSISTANT_OPENING] : [USER_LINE],
    ...(shape.tools === undefined ? {} : { tools: shape.tools, toolChoice: { type: "auto" as const } }),
  });
  const [first] = recorded;
  const api = first === undefined ? undefined : reachedApi(first.url);
  if (first === undefined || api === undefined) {
    throw new Error("the turn reached no scripted endpoint");
  }
  return { api, path: new URL(first.url).pathname, connection, turn };
}

async function refused(row: Row, shape: Shape): Promise<ProviderError> {
  await using root = await createRuntimeRoot({
    providerFetch: (input, init) => Promise.reject(new Error(`a refused turn dialed ${new Request(input, init).url}`)),
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: row.providerId,
    model: row.model,
    api: row.api ?? "auto",
    declared: row.declared ?? STATED_KIND_ONLY,
  });
  const error = await root.app.runtime.executor
    .runChatTurn({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      params: shape.params ?? {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: shape.endsOnAssistant === true ? [USER_LINE, ASSISTANT_OPENING] : [USER_LINE],
      ...(shape.tools === undefined ? {} : { tools: shape.tools, toolChoice: { type: "auto" as const } }),
    })
    .then(
      () => undefined,
      (failure: unknown) => failure,
    );
  if (!(error instanceof ProviderError)) {
    throw new Error("the turn did not refuse with a ProviderError", { cause: error });
  }
  return error;
}

const GPT_TOOLS_ON_RESPONSES: Row = { providerId: OPENAI, model: "gpt-6.2-sol" };
const GPT_TOOLS_NEED_REASONING_OFF: Row = { providerId: OPENAI, model: "gpt-6-luna" };
const TERRA_TOOLS_NEED_REASONING_OFF: Row = { providerId: OPENAI, model: "gpt-6.1-terra" };
const DEEPSEEK_ROW: Row = { providerId: DEEPSEEK, model: "deepseek-v4-pro" };
/** A vLLM model that continues a prefill and thinks: the row's chat route turns thinking off under a prefill. */
const VLLM_THINKING: Row = {
  providerId: VLLM,
  model: "qwen3.8-27b",
  declared: declaredCapabilitySchema.parse({
    ...generationCapability({
      reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
      turns: { assistantPrefill: true, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict", explicitPromptCache: false },
    }),
    server: { detectServer: false },
  }),
};

test("OpenAI 6.2: a plain turn and a turn with tools both go to Responses, the model's native api", async () => {
  const plain = await send(GPT_TOOLS_ON_RESPONSES, {}, "responses");
  expect(plain.api).toBe("responses");
  // The resolve offers both routes with chat completions first; the selector, not the resolve, moved the turn.
  expect(plain.connection.routes?.map((route) => route.api)).toEqual(["chat-completions", "responses"]);
  expect(plain.connection.api).toBe("chat-completions");

  const tools = await send(GPT_TOOLS_ON_RESPONSES, { tools: [LOOKUP] }, "responses");
  expect(tools.api).toBe("responses");
});

test("OpenAI 6: tools with thinking go to Responses, and the same tools with thinking off carry on a chat completions pin", async () => {
  expect((await send(GPT_TOOLS_NEED_REASONING_OFF, { tools: [LOOKUP], params: { effort: "high" } }, "responses")).api).toBe("responses");
  const pinned: Row = { ...GPT_TOOLS_NEED_REASONING_OFF, api: "chat-completions" };
  const off = await send(pinned, { tools: [LOOKUP], params: { effort: "none" } }, "chat-completions");
  expect(off.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.sdkUnsupportedTool }));
  // Control: the same pin with thinking on is refused, naming Responses as the route auto would send it on.
  const on = await refused(pinned, { tools: [LOOKUP], params: { effort: "high" } });
  expect(on.uncomposable).toMatchObject({ pinned: "chat-completions", auto: "responses" });
});

test("OpenAI 6.1 Terra: a tool turn at its default or any stated effort goes to Responses, and only effort none carries on a chat pin", async () => {
  // The default effort is `medium`, which the chat route answers 400, so no unstated effort may reach it.
  expect((await send(TERRA_TOOLS_NEED_REASONING_OFF, { tools: [LOOKUP] }, "responses")).api).toBe("responses");
  expect((await send(TERRA_TOOLS_NEED_REASONING_OFF, { tools: [LOOKUP], params: { effort: "low" } }, "responses")).api).toBe("responses");
  const pinned: Row = { ...TERRA_TOOLS_NEED_REASONING_OFF, api: "chat-completions" };
  const off = await send(pinned, { tools: [LOOKUP], params: { effort: "none" } }, "chat-completions");
  expect(off.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.sdkUnsupportedTool }));
  // Control: the pin at the default effort is refused, naming Responses as the route auto would send it on.
  const unset = await refused(pinned, { tools: [LOOKUP] });
  expect(unset.uncomposable).toMatchObject({ pinned: "chat-completions", auto: "responses" });
});

test("DeepSeek: a continued turn the plain chat route cannot continue goes to the /beta chat route by its data alone", async () => {
  // The row offers each route it states, in row order: two chat routes told apart by their paths, then the others.
  const plain = await send(DEEPSEEK_ROW, {}, "chat-completions");
  expect(plain.connection.routes?.map((route) => [route.api, route.route.path])).toEqual([
    ["chat-completions", null],
    ["chat-completions", "/beta"],
    ["responses", null],
    ["anthropic-messages", "/anthropic"],
  ]);
  // A closed turn composes whole on the first route, the plain base.
  expect([plain.api, plain.path.startsWith("/beta/")]).toEqual(["chat-completions", false]);
  // The plain route states no prefix flag, so a continued turn would lose its continuation there; the /beta route states
  // it, so the selector sends the turn there whole and nothing is given up.
  const continued = await send(DEEPSEEK_ROW, { endsOnAssistant: true }, "chat-completions");
  expect([continued.api, continued.path.startsWith("/beta/")]).toEqual(["chat-completions", true]);
  expect(continued.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.prefillContinuationLost }));
});

test("DeepSeek pinned to chat completions: a pin names the api, so a continued turn still reaches the /beta path of it", async () => {
  const pinned: Row = { ...DEEPSEEK_ROW, api: "chat-completions" };
  const closed = await send(pinned, {}, "chat-completions");
  // The pin offers both paths of its api, and the routes of other apis only answer for auto.
  expect(closed.connection.routes?.map((route) => [route.api, route.route.path])).toEqual([
    ["chat-completions", null],
    ["chat-completions", "/beta"],
  ]);
  expect(closed.connection.unpinnedRoutes?.map((route) => route.api)).toEqual(["responses", "anthropic-messages"]);
  expect(closed.path.startsWith("/beta/")).toBe(false);
  const continued = await send(pinned, { endsOnAssistant: true }, "chat-completions");
  expect([continued.api, continued.path.startsWith("/beta/")]).toEqual(["chat-completions", true]);
  expect(continued.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.prefillContinuationLost }));
});

test("DeepSeek: a continued turn with tools that no route carries whole rides the first route and says what it gave up", async () => {
  const sent = await send(DEEPSEEK_ROW, { tools: [LOOKUP], endsOnAssistant: true }, "chat-completions");
  // The /beta route's stamp gives way to the tools and the plain route cannot continue the row, so row order decides: the
  // first route carries the turn with its fallback, and the fallback's warning names what it ran instead.
  expect([sent.api, sent.path.startsWith("/beta/")]).toEqual(["chat-completions", false]);
  expect(sent.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.prefillContinuationLost }));
});

test("vLLM: a continued thinking turn stays on chat completions with thinking off for the turn, and says so", async () => {
  const sent = await send(VLLM_THINKING, { params: { effort: "high" }, endsOnAssistant: true }, "chat-completions");
  expect(sent.api).toBe("chat-completions");
  expect(sent.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.reasoningDroppedForPrefill }));
});

test("a continued turn no route of the row can continue goes out on the first route and says the continuation was lost", async () => {
  // A model that takes no prefill: the row's routes all send the trailing row as a plain message.
  const noPrefill = declaredCapabilitySchema.parse({ ...generationCapability(), server: { detectServer: false } });
  const lost = await send({ providerId: VLLM, model: "qwen3.8-27b", declared: noPrefill }, { endsOnAssistant: true }, "chat-completions");
  expect(lost.api).toBe("chat-completions");
  expect(lost.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.prefillContinuationLost }));
  // Control: a model that takes a prefill continues it on the first route, and nothing is lost.
  const kept = await send(VLLM_THINKING, { endsOnAssistant: true }, "chat-completions");
  expect(nonEmpty(kept.turn.events).filter((event) => event.kind === "warning" && event.code === WARNING_CODE.prefillContinuationLost)).toEqual([]);
});

test("a turn no offered route carries is refused naming each route and what collided there", async () => {
  // The row's own declaration says tool calls need reasoning off, so it holds on each of the server's three routes.
  const declared = declaredCapabilitySchema.parse({
    ...generationCapability({
      reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
      tools: { parallel: true, requiresReasoningOff: true },
    }),
    server: { detectServer: false },
  });
  const error = await refused({ providerId: VLLM, model: "qwen3.8-27b", declared }, { tools: [LOOKUP], params: { effort: "high" } });
  expect(error.kind).toBe("uncomposable");
  // Each route is named with the row that collided there, and each route's collision carries its cause for the client.
  expect(error.message).toContain("chat-completions: ");
  expect(error.message).toContain("responses: ");
  expect(error.message).toContain("anthropic-messages: ");
  expect(error.message.split(REASONING_FORBIDS_TOOLS.reason).length - 1).toBe(3);
  expect(error.violations).toEqual([
    { kind: "no-vehicle", mode: "guided-decoding", cause: "tools-with-reasoning" },
    { kind: "no-vehicle", mode: "guided-decoding", cause: "tools-with-reasoning" },
    { kind: "no-vehicle", mode: "anthropic-format", cause: "tools-with-reasoning" },
  ]);
});

test("a pinned connection is never moved: a tools turn its route cannot carry goes without the tools and says so, while auto moves it", async () => {
  const pinned: Row = { ...GPT_TOOLS_ON_RESPONSES, api: "chat-completions" };
  // A plain turn goes where the pin says; the row's other route is folded only to answer for auto.
  const plain = await send(pinned, {}, "chat-completions");
  expect(plain.connection.routes).toBeUndefined();
  expect(plain.connection.unpinnedRoutes?.map((route) => route.api)).toEqual(["responses"]);

  // The pin composes with a fallback, so it sends: on its own route, with the tools withdrawn and the withdrawal told.
  const withdrawn = await send(pinned, { tools: [LOOKUP] }, "chat-completions");
  expect(withdrawn.api).toBe("chat-completions");
  expect(withdrawn.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.sdkUnsupportedTool }));
  // Control: the same ask on an auto row takes the Responses route that carries the tools, with nothing withdrawn.
  const auto = await send(GPT_TOOLS_ON_RESPONSES, { tools: [LOOKUP] }, "responses");
  expect(auto.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.sdkUnsupportedTool }));
});

/** The route-offer warnings a turn raised: the routes `auto` would have sent a pinned turn on. */
function routeOffers(turn: ChatResult): readonly (ChatApi | undefined)[] {
  return turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.pinnedRouteFellBack ? [event.autoApi] : []));
}

test("a pinned turn that gave something up names the route auto would send it on whole, once, and a pin that gave up nothing names none", async () => {
  const pinned: Row = { ...GPT_TOOLS_ON_RESPONSES, api: "chat-completions" };
  const withdrawn = await send(pinned, { tools: [LOOKUP] }, "chat-completions");
  expect(routeOffers(withdrawn.turn)).toEqual(["responses"]);
  // Control: the same pin with nothing withdrawn raises no offer.
  expect(routeOffers((await send(pinned, {}, "chat-completions")).turn)).toEqual([]);
});

test("a pinned turn that gave something up names no route when every other route would give it up too", async () => {
  const declared = declaredCapabilitySchema.parse({ kind: "generation", server: { detectServer: false }, generation: { input: ["text"], tools: null } });
  const pinned: Row = { providerId: VLLM, model: "qwen3.8-27b", declared, api: "chat-completions" };
  const withdrawn = await send(pinned, { tools: [LOOKUP] }, "chat-completions");
  // The fallback itself is told; the offer is not, because no route of the row carries the tools.
  expect(withdrawn.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.sdkUnsupportedTool }));
  expect(routeOffers(withdrawn.turn)).toEqual([]);
});

test("an auto row whose every route cannot carry the tools sends on its first route without them, and cannot force a round", async () => {
  const declared = declaredCapabilitySchema.parse({ kind: "generation", server: { detectServer: false }, generation: { input: ["text"], tools: null } });
  const toolless: Row = { providerId: VLLM, model: "qwen3.8-27b", declared };
  const withdrawn = await send(toolless, { tools: [LOOKUP] }, "chat-completions");
  expect(withdrawn.connection.routes?.map((route) => route.api)).toEqual(["chat-completions", "responses", "anthropic-messages"]);
  expect(withdrawn.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.sdkUnsupportedTool }));
  expect(forcedRoundOn(withdrawn.connection)).toBe(false);
});

test("a forced round is judged on the route the selector sends it on, not the row's first route", async () => {
  // The row's first route cannot carry tools, so its turn moves to Responses, which does: the round goes out forced.
  const sent = await send(GPT_TOOLS_ON_RESPONSES, {}, "responses");
  expect(sent.connection.api).toBe("chat-completions");
  expect(forcedRoundOn(sent.connection)).toBe(true);
  // Control: a pin is never moved, so the same row pinned to the route that cannot carry tools cannot force a round.
  const pinned = await send({ ...GPT_TOOLS_ON_RESPONSES, api: "chat-completions" }, {}, "chat-completions");
  expect(forcedRoundOn(pinned.connection)).toBe(false);
});

test("a pinned turn no route of its row carries says auto would not carry it either", async () => {
  // The row's own declaration says tool calls need reasoning off, so it holds on both of the server's routes.
  const declared = declaredCapabilitySchema.parse({
    ...generationCapability({
      reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
      tools: { parallel: true, requiresReasoningOff: true },
    }),
    server: { detectServer: false },
  });
  const pinned: Row = { providerId: VLLM, model: "qwen3.8-27b", declared, api: "chat-completions" };
  const error = await refused(pinned, { tools: [LOOKUP], params: { effort: "high" } });
  expect(error.message.split(REASONING_FORBIDS_TOOLS.reason).length - 1).toBe(1);
  expect(error.violations).toEqual([{ kind: "no-vehicle", mode: "guided-decoding", cause: "tools-with-reasoning" }]);
  expect(error.kind).toBe("uncomposable");
  expect(error.retryable).toBe(false);
  expect(error.uncomposable).toEqual({ pinned: "chat-completions", auto: null, conflicts: [REASONING_FORBIDS_TOOLS.id] });
  // Positive control: the same pin with thinking off carries the tools on its own route.
  expect((await send(pinned, { tools: [LOOKUP], params: { effort: "none" } }, "chat-completions")).api).toBe("chat-completions");
});

test("a one-route row offers no choice, so its turn goes where it went before", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "ok" }));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID),
    model: "local",
    baseUrl: RUNTIME_ENDPOINT,
    capability: generationCapability(),
  });
  expect(connection.routes).toBeUndefined();
  await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    tools: [LOOKUP],
    toolChoice: { type: "auto" },
  });
  expect(recorded.map((request) => reachedApi(request.url))).toEqual(["chat-completions"]);
});

test("a value only a later route's model takes rides the turn, which the selector sends to the route that carries it", async () => {
  // `parallelToolCalls` is a control only a model that takes tools states: gpt-6.2-sol takes none on chat completions
  // and does on Responses. Stated over the connection's routes, the value stays, because the Responses route takes it.
  const intent: SentIntent = { advanced: { parallelToolCalls: false } };
  const sent = await send(GPT_TOOLS_ON_RESPONSES, {}, "responses");
  const stated = statedSentOnConnection(intent, sent.connection);
  expect(stated).toEqual(intent);
  const asked: ChatRequest = {
    connection: transcriptConnection(sent.connection),
    signal: new AbortController().signal,
    params: stated,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    tools: [LOOKUP],
  };
  expect(routedChatRequest(asked)).toMatchObject({ connection: { api: "responses" }, params: intent });
  // Control: pinned to chat completions, the tool turn gives the switch up there, so the pin names Responses.
  const pinned = await send({ ...GPT_TOOLS_ON_RESPONSES, api: "chat-completions" }, {}, "chat-completions");
  expect(routedChatRequest({ ...asked, connection: transcriptConnection(pinned.connection), params: intent }).routeOffer).toBe("responses");
  // A value no route's model takes is gone before any route sees it (D68).
  expect(statedOnConnection({ minP: 0.1 }, sent.connection)).toEqual({});
});

/** A server whose plain route continues a trailing row as it is and whose `/beta` route stamps a prefix continue. */
const PLAIN_THEN_PREFIX: ProviderDefInput = {
  id: "plain-then-prefix",
  label: "Plain then prefix",
  auth: "apiKey",
  baseUrl: RUNTIME_ENDPOINT,
  catalog: "url",
  metered: false,
  routes: [
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"], features: { prefill: "none" } },
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"], path: "/beta", features: { prefill: "prefix-flag" } },
  ],
};
const SEED = "AUTHORED-SEED";

test("a continue that composes whole on the first route except for its seed goes to the route that stamps the seed", async () => {
  await using root = await createRuntimeRoot();
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: PLAIN_THEN_PREFIX });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse(PLAIN_THEN_PREFIX.id),
    model: "seed-model",
    api: "auto",
    capability: generationCapability({ reasoning: EFFORT_REASONING, turns: PREFILL_TURNS }),
  });
  const params = statedSentOnConnection({ reasoningSeed: SEED }, connection);
  const asked: ChatRequest = {
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params,
    prefillReasoning: SEED,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE, ASSISTANT_OPENING],
  };
  // The first route's model takes no seed, but the `/beta` route's does, so the value rides the turn.
  expect(params).toEqual({ reasoningSeed: SEED });
  // The plain route continues the row with no fallback and drops only the seed, so the route that stamps it wins.
  expect(routedChatRequest(asked).connection.route.path).toBe("/beta");
  // Control: with no seed nothing is given up on the first route, so row order keeps the turn there.
  const unseeded = { ...asked, params: {}, prefillReasoning: undefined };
  expect(routedChatRequest(unseeded).connection.route.path).toBeNull();
});

/** A server whose chat-completions route spells the effort word, which has no display channel, and whose
 *  Anthropic Messages route spells the thinking display. */
const DISPLAY_SPLIT: ProviderDefInput = {
  id: "display-split",
  label: "Display split",
  auth: "apiKey",
  baseUrl: RUNTIME_ENDPOINT,
  catalog: "url",
  metered: false,
  routes: [
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"], features: { effort: EFFORT_SPELLING.reasoningEffort } },
    { wire: WIRE.anthropicMessages, apis: ["anthropic-messages"], path: "/anthropic" },
  ],
};

test("a pinned turn that composes but drops a stated value names the route auto would send it on whole", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "Found it." }), 2);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: DISPLAY_SPLIT });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse(DISPLAY_SPLIT.id),
    model: "display-model",
    api: "chat-completions",
    capability: generationCapability(),
  });
  const turnWith = async (intent: SentIntent): Promise<ChatResult> =>
    await root.app.runtime.executor.runChatTurn({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      params: statedSentOnConnection(intent, connection),
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [USER_LINE],
    });
  // The pin composes with no fallback and sends; only the display is dropped, and the Messages route would keep it.
  const dropped = await turnWith({ thinkingDisplay: "summarized" });
  expect(recorded.map((request) => reachedApi(request.url))).toEqual(["chat-completions"]);
  expect(dropped.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.displayDropped }));
  expect(routeOffers(dropped)).toEqual(["anthropic-messages"]);
  // Control: a turn that states no display gives nothing up, so the pin raises no offer.
  expect(routeOffers(await turnWith({}))).toEqual([]);
});

/** A server whose chat-completions route spells no effort field, and whose Anthropic Messages route spells one. */
const NO_EFFORT_FIELD: ProviderDefInput = {
  id: "no-effort-field",
  label: "No effort field",
  auth: "apiKey",
  baseUrl: RUNTIME_ENDPOINT,
  catalog: "url",
  metered: false,
  routes: [
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
    { wire: WIRE.anthropicMessages, apis: ["anthropic-messages"], path: "/anthropic" },
  ],
};

test("an effort the preset does not state is no loss where a route cannot send it, while a stated one moves auto and raises the pin's offer", async () => {
  await using root = await createRuntimeRoot();
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: NO_EFFORT_FIELD });
  const routed = async (api: ChatApi | "auto", intent: SentIntent): Promise<ChatRequest> => {
    // The model thinks adaptively, so a turn with no effort stated still resolves the house default effort.
    const connection = await wireConnection(root, {
      task: "chat",
      providerId: providerIdSchema.parse(NO_EFFORT_FIELD.id),
      model: "effort-model",
      api,
      capability: generationCapability(),
    });
    return routedChatRequest({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      params: statedSentOnConnection(intent, connection),
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [USER_LINE],
    });
  };
  const stated: SentIntent = { effort: "high" };
  // Auto: the default effort the chat route cannot send keeps the turn there; a stated one moves it to the route that sends it.
  expect((await routed("auto", {})).connection.api).toBe("chat-completions");
  expect((await routed("auto", stated)).connection.api).toBe("anthropic-messages");
  // Pinned: the same default raises no offer; the stated effort names the route that would send it.
  expect((await routed("chat-completions", {})).routeOffer).toBeUndefined();
  expect((await routed("chat-completions", stated)).routeOffer).toBe("anthropic-messages");
});

/** The Google chat ids, bare as the built-in row's catalog stores them (`googleModelId`). */
const GOOGLE_CHAT_IDS = [
  "gemini-4-carbon",
  "gemini-4-neon",
  "gemini-4-hydrogen",
  "gemini-4-argon",
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-pro-preview",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemma-4-31b-it",
  "gemma-4-26b-a4b-it",
] as const;

test("every Google chat id on auto stays on the native route at no effort, off and every level", async () => {
  await using root = await createRuntimeRoot();
  const efforts: readonly SentIntent[] = [{}, ...INTENT_EFFORT_LEVELS.map((effort) => ({ effort }))];
  const moved: string[] = [];
  for (const model of GOOGLE_CHAT_IDS) {
    const connection = await wireConnection(root, {
      task: "chat",
      providerId: providerIdSchema.parse("google"),
      model,
      api: "auto",
      declared: declaredCapabilitySchema.parse({ kind: "generation" }),
    });
    for (const intent of efforts) {
      const routed = routedChatRequest({
        connection: transcriptConnection(connection),
        signal: new AbortController().signal,
        params: statedSentOnConnection(intent, connection),
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        history: [USER_LINE],
      });
      if (routed.connection.api !== WIRE.googleGenerativeAi) {
        moved.push(`${model} ${intent.effort ?? "unset"} -> ${routed.connection.api}`);
      }
    }
  }
  expect(moved).toEqual([]);
});

test("Gemini on auto keeps the native route, and a pin on chat completions reaches Google's OpenAI-compatible layer", async () => {
  await using root = await createRuntimeRoot();
  const routed = async (api: "auto" | "chat-completions"): Promise<ChatRequest> => {
    const connection = await wireConnection(root, {
      task: "chat",
      providerId: providerIdSchema.parse("google"),
      model: "gemini-4-hydrogen",
      api,
      declared: declaredCapabilitySchema.parse({ kind: "generation" }),
    });
    return routedChatRequest({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [USER_LINE],
    });
  };
  const auto = await routed("auto");
  expect(auto.connection.api).toBe("google-generative-ai");
  expect(auto.connection.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta");
  const pinned = await routed("chat-completions");
  expect(pinned.connection.api).toBe("chat-completions");
  expect(pinned.connection.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
});

// Gemini 4 takes a level; only Gemini 2.5 Flash turns thinking off on the compatible layer (aistudio.google.com/docs/openai).
const COMPAT_EFFORTS = [
  { model: "gemini-4-hydrogen", effort: "low" },
  { model: "gemini-2.5-flash", effort: "none" },
] as const;

test("Gemini pinned to Google's compatible layer sends a set effort and thinking off as reasoning_effort", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "ok" }), COMPAT_EFFORTS.length);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  for (const { model, effort } of COMPAT_EFFORTS) {
    const connection = await wireConnection(root, {
      task: "chat",
      providerId: providerIdSchema.parse("google"),
      model,
      api: "chat-completions",
      declared: declaredCapabilitySchema.parse({ kind: "generation" }),
    });
    await root.app.runtime.executor.runChatTurn({
      connection: transcriptConnection(connection),
      signal: new AbortController().signal,
      params: statedSentOnConnection({ effort }, connection),
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [USER_LINE],
    });
  }
  expect(recorded.map((request) => new URL(request.url).pathname)).toEqual(COMPAT_EFFORTS.map(() => "/v1beta/openai/chat/completions"));
  expect(recorded.map((request) => request.body["reasoning_effort"])).toEqual(["low", "none"]);
  expect(recorded.map((request) => request.body["chat_template_kwargs"])).toEqual([undefined, undefined]);
});
