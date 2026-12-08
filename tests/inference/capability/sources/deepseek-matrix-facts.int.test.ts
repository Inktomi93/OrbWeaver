// DeepSeek facts the model matrix measured (`docs/law/model-matrix-deepseek.md`), resolved through the curated rows and
// sent through the real executor: a stop list past 16 is clipped on the chat and Messages routes, the Messages route
// carries the samplers it takes and no structured carrier, and a schema turn composes on the chat route. Each turn case
// records the body the route sent.
// @subject packages/inference/src/capability/sources/curated/deepseek.ts
// @subject packages/inference/src/route/select.ts
// Model ids: each case names the matrix row it reads, so earlier-generation and shut-down ids stay beside the current ones; moving a case to the newest id would read a different row.
import type { Capability, ChatApi, GenerationCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatHistoryMessage, ChatResult } from "@orb/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, openAiServer, recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const MODEL = "deepseek-flash";
const ASK: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Say hello." }] };
const ANSWER: ResponseFormat = { name: "answer", schema: projectJsonSchema(z.object({ answer: z.string() })) };
const STOP_LIMIT = 16;
const STOPS = Array.from({ length: STOP_LIMIT + 1 }, (_, index) => `stop-${index}`);

function generation(capability: Capability | undefined): GenerationCapability {
  if (capability?.kind !== "generation") {
    throw new Error(`the route resolved as ${capability?.kind ?? "no capability"}`);
  }
  return capability.generation;
}

function dropsOf(turn: ChatResult, knob: string): readonly unknown[] {
  return turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped && event.knob === knob);
}

/** The routes `auto` would have sent a pinned turn on, one per turn that gave something up. */
function pinnedFallbacks(turn: ChatResult): readonly (ChatApi | undefined)[] {
  return turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.pinnedRouteFellBack ? [event.autoApi] : []));
}

/** The facts each DeepSeek route resolves to, by its api, on an `auto` connection. */
async function routeFacts(): Promise<ReadonlyMap<ChatApi, GenerationCapability>> {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "auto" });
  const routes = connection.routes ?? [];
  return new Map(routes.map((route) => [route.api, generation(route.capability)] as const));
}

test("the chat and Messages routes state the stop ceiling and the cache minimum, and the Messages route states the samplers it takes and no structured carrier", async () => {
  const facts = await routeFacts();
  const chat = facts.get("chat-completions");
  const messages = facts.get("anthropic-messages");
  expect(chat?.maxStopSequences).toBe(STOP_LIMIT);
  expect(messages?.maxStopSequences).toBe(STOP_LIMIT);
  // `json_object` is documented and a schema is enforced in practice, so the chat route offers both.
  expect(chat?.output.structured).toEqual(["schema", "json-object"]);
  // The route takes temperature, top_p and stop, accepts top_k and ignores it, and takes no response format.
  expect(Object.keys(messages?.sampling ?? {}).toSorted()).toEqual(["stop", "temperature", "topP"]);
  // The service takes 2, and the SDK this wire sends through clamps at 1.
  expect(messages?.sampling.temperature).toEqual({ min: 0, max: 1 });
  expect(messages?.output.structured).toEqual([]);
  // A repeat of a 256-token prompt hit nothing and one of 258 hit 124, so the 4,096 floor is wrong on every route.
  for (const [api, cell] of facts) {
    expect(cell.turns?.cacheMinTokens, api).toBe(257);
  }
});

test("a stop list of 17 goes out as 16 on the chat route with one warning, and a list of 16 rides whole", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "ok" }), 2);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
  const turn = async (params: UserIntent): Promise<ChatResult> =>
    await root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params,
      systemPrompt: { static: "You are terse.", dynamic: "" },
      history: [ASK],
    });
  const clipped = await turn({ stop: STOPS });
  expect(recorded[0]?.body["stop"]).toEqual(STOPS.slice(0, STOP_LIMIT));
  expect(dropsOf(clipped, "stop")).toHaveLength(1);
  // Control: a list at the ceiling rides whole and names nothing.
  const whole = await turn({ stop: STOPS.slice(0, STOP_LIMIT) });
  expect(recorded[1]?.body["stop"]).toEqual(STOPS.slice(0, STOP_LIMIT));
  expect(dropsOf(whole, "stop")).toEqual([]);
});

test("the Messages route sends temperature, top_p and a clipped stop list, and drops the top_k the service ignores", async () => {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      recorded.push(await recordRequest(input, init));
      return anthropicSse(anthropicTextReply(MODEL));
    },
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "anthropic-messages" });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: { effort: "none", temperature: 0.8, topP: 0.9, topK: 5, stop: STOPS },
    systemPrompt: { static: "You are terse.", dynamic: "" },
    history: [ASK],
  });
  const sent = present(recorded[0]);
  expect(sent.body).toMatchObject({ temperature: 0.8, ["top_p"]: 0.9, ["stop_sequences"]: STOPS.slice(0, STOP_LIMIT) });
  expect(sent.body).not.toHaveProperty("top_k");
  expect(dropsOf(turn, "topK")).toHaveLength(1);
  expect(dropsOf(turn, "stop")).toHaveLength(1);
});

test("a schema turn on an auto DeepSeek connection is sent on the chat route as a json_schema response format", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: '{"answer":"hi"}' }));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "auto" });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: { effort: "high" },
    systemPrompt: { static: "You are terse.", dynamic: "" },
    history: [ASK],
    responseFormat: ANSWER,
  });
  expect(new URL(recorded[0]?.url ?? "").pathname).toBe("/v1/chat/completions");
  expect(recorded[0]?.body).toMatchObject({ ["response_format"]: { type: "json_schema" } });
  expect(pinnedFallbacks(turn)).toEqual([]);
});

test("a schema turn pinned to the Messages route, which carries no response format, names the chat route as the one that carries it whole", async () => {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      recorded.push(await recordRequest(input, init));
      return anthropicSse(anthropicTextReply(MODEL, '{"answer":"hi"}'));
    },
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "anthropic-messages" });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: { effort: "high" },
    systemPrompt: { static: "You are terse.", dynamic: "" },
    history: [ASK],
    responseFormat: ANSWER,
  });
  // The pin is never moved, so the turn went out on the Messages route, and the turn says where auto would have sent it.
  expect(new URL(recorded[0]?.url ?? "").pathname).toBe("/anthropic/v1/messages");
  expect(pinnedFallbacks(turn)).toEqual(["chat-completions"]);
});

test("the Responses route offers every tool form and a schema without optional fields, and refuses a prefill the Messages route continues", async () => {
  const facts = await routeFacts();
  const responses = facts.get("responses");
  const messages = facts.get("anthropic-messages");
  const forms = { parallel: true, requiredChoice: true, namedChoice: true, noneChoice: true, parallelControl: false };
  expect(responses?.tools).toMatchObject(forms);
  expect(messages?.tools).toMatchObject(forms);
  expect({ structured: responses?.output.structured, limits: responses?.output.structuredLimits }).toEqual({
    structured: ["schema"],
    limits: { maxOptionalProps: 0 },
  });
  // The Responses route ignores `stop` silently, so it offers none; the Messages route sends it.
  expect([responses?.sampling.temperature, responses?.sampling.stop, messages?.sampling.stop]).toEqual([{ min: 0, max: 2 }, false, true]);
  expect([responses?.turns?.assistantPrefill, messages?.turns?.assistantPrefill]).toEqual([false, true]);
  // Token logprobs ride the OpenAI-shaped routes only.
  expect([facts.get("chat-completions")?.logprobs, responses?.logprobs, messages?.logprobs]).toEqual([{ maxDepth: 20 }, { maxDepth: 20 }, undefined]);
});

test("the direct aliases resolve as the Flash model, V4 Pro takes text only, and DeepSeek on another route states no reasoning", async () => {
  await using root = await createRuntimeRoot();
  const facts: Record<string, unknown> = {};
  for (const model of ["deepseek-chat", "deepseek-reasoner", "deepseek-v4-pro"]) {
    const cell = generation((await wireConnection(root, { task: "chat", providerId: "deepseek", model })).capability);
    facts[model] = {
      window: cell.context.window,
      output: cell.output.maxTokens.max,
      levels: cell.reasoning.effortLevels,
      effort: cell.reasoning.defaultEffort,
      input: cell.input,
    };
  }
  const flash = { window: 1_048_576, output: 393_216, levels: ["low", "high", "max"], effort: "high", input: ["text", "image", "file"] };
  expect(facts).toEqual({ ["deepseek-chat"]: flash, ["deepseek-reasoner"]: flash, ["deepseek-v4-pro"]: { ...flash, input: ["text"] } });
  const elsewhere = generation(
    (await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "deepseek/deepseek-v4-pro" })).capability,
  );
  expect({ mode: elsewhere.reasoning.mode, enabled: elsewhere.reasoning.enabled }).toEqual({ mode: "none", enabled: false });
});
