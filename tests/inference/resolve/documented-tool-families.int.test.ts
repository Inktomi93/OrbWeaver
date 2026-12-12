// A model whose vendor documents tool calling sends a tool turn's tools on the routes that serve it with no list of
// its own: a Custom endpoint at the vendor's API, and a vLLM server, which states no tools on any production route.
// LM Studio states them where its v0 list names `tool_use`. A model the vendor documents without tools, or that LM
// Studio does not mark, still drops them with the warning.
// A forced or "none" choice the vendor's own API refuses rides as `auto`, or as no tools for "none". LM Studio's MLX engine
// forces no call on any route, its Messages route included.
// @subject packages/inference/src/capability/sources/curated/xai.ts
// @subject packages/inference/src/capability/sources/curated/mistral.ts
// @subject packages/inference/src/capability/sources/curated/meta.ts
// @subject packages/inference/src/capability/sources/curated/open-weights.ts
// @subject packages/inference/src/catalog/endpoint.ts
// Model ids: each row is the vendor's documented tool behaviour for one named generation (grok-4.3, kimi-k2.6, glm-4.x and 5.1, Llama 3.1), so earlier ids stay beside the current ones.

import type { DeclaredCapability, GenerationCapability, ProviderId } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, declaredCapabilitySchema, providerIdSchema, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ChatRequest, ChatResult, ChatTool, Resolved } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, openAiServer, recordRequest, resolvedFor, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, createServerHarness, RUNTIME_ENDPOINT, wireConnection } from "../roles/runtime.fixtures.ts";

const CUSTOM: ProviderId = providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID);
const VLLM: ProviderId = providerIdSchema.parse(VLLM_PROVIDER_ID);
const LM_STUDIO: ProviderId = providerIdSchema.parse("lm-studio");

/** The row states its kind alone, so every tools fact is the fold's. */
const STATED_KIND_ONLY: DeclaredCapability = declaredCapabilitySchema.parse({ kind: "generation", server: { detectServer: false } });

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Look it up." }] };
const LOOKUP: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look up a fact",
  inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
};

type ToolChoice = NonNullable<Extract<ChatRequest, { readonly history: unknown }>["toolChoice"]>;

const MODEL_DECIDES: ToolChoice = { type: "auto" };
const REQUIRED: ToolChoice = { type: "required" };
const NAMED: ToolChoice = { type: "tool", toolName: LOOKUP.name };
const NO_CALL: ToolChoice = { type: "none" };

interface Sent {
  readonly body: RecordedRequest["body"];
  readonly turn: ChatResult;
  readonly tools: GenerationCapability["tools"];
}

/** The tool choice and intent a turn asks with. */
interface TurnAsk {
  readonly toolChoice?: ToolChoice;
  readonly params?: UserIntent;
}

/** One tool turn on `connection` under `toolChoice`, through the real executor, and the body the endpoint received. */
async function turnOn(
  root: ServerTestHarness,
  connection: Resolved<"chat">,
  recorded: readonly RecordedRequest[],
  { toolChoice = MODEL_DECIDES, params = {} }: TurnAsk = {},
): Promise<Sent> {
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    tools: [LOOKUP],
    toolChoice,
  });
  const [sent] = recorded;
  if (sent === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  const capability = connection.capability;
  return { body: sent.body, turn, tools: capability.kind === "generation" ? capability.generation.tools : undefined };
}

/** A tool turn on a curated model served by `providerId` at a scripted endpoint that answers only the chat call. */
async function sendOn(providerId: ProviderId, model: string, ask?: TurnAsk): Promise<Sent> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "Found it." }));
  await using root = await createRuntimeRoot({
    providerFetch: (input, init) => {
      const request = new Request(input, init);
      return new URL(request.url).pathname.endsWith("/chat/completions") ? server.execute(request) : Promise.resolve(new Response(null, { status: 404 }));
    },
  });
  const connection = await wireConnection(root, { task: "chat", providerId, model, api: "chat-completions", declared: STATED_KIND_ONLY });
  return await turnOn(root, connection, recorded, ask);
}

function withdrawals(turn: ChatResult): number {
  return turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.sdkUnsupportedTool).length;
}

/** Each family's served name on the route that reads only the curated rows, and the parallel claim its docs make. */
const DOCUMENTED = [
  { provider: CUSTOM, model: "grok-4.3", parallel: true },
  { provider: CUSTOM, model: "grok-4.20-0309-non-reasoning", parallel: true },
  { provider: CUSTOM, model: "mistral-large-latest", parallel: true },
  { provider: VLLM, model: "mistralai/Mistral-Small-3.2-24B-Instruct-2506", parallel: true },
  { provider: VLLM, model: "meta-llama/Llama-3.1-8B-Instruct", parallel: false },
  { provider: VLLM, model: "meta-llama/Llama-3.3-70B-Instruct", parallel: true },
  { provider: VLLM, model: "meta-llama/Llama-4-Scout-17B-16E-Instruct", parallel: true },
  { provider: VLLM, model: "moonshotai/Kimi-K2-Instruct", parallel: false },
  { provider: VLLM, model: "zai-org/GLM-4.6", parallel: false },
  { provider: VLLM, model: "MiniMaxAI/MiniMax-M2", parallel: false },
  { provider: VLLM, model: "NousResearch/Hermes-3-Llama-3.1-8B", parallel: true },
] as const;

test.for(DOCUMENTED)("$model on $provider sends a tool turn's tools, with nothing withdrawn", async ({ provider, model, parallel }) => {
  const { body, turn, tools } = await sendOn(provider, model);
  expect(body["tools"]).toEqual([expect.objectContaining({ type: "function", function: expect.objectContaining({ name: LOOKUP.name }) })]);
  expect(withdrawals(turn)).toBe(0);
  expect(tools).toMatchObject({ parallel });
});

/** Models the same families' docs leave without tool calling: Llama 3 before 3.1, Mistral 7B before v0.3, and the GLM
 *  vision checkpoint no tool parser lists. */
const UNDOCUMENTED = ["meta-llama/Meta-Llama-3-8B-Instruct", "mistralai/Mistral-7B-Instruct-v0.2", "zai-org/GLM-4.5V"] as const;

test.for(UNDOCUMENTED)("%s on vLLM still drops a tool turn's tools and says so", async (model) => {
  const { body, turn, tools } = await sendOn(VLLM, model);
  expect(tools).toBeUndefined();
  expect(body["tools"]).toBeUndefined();
  expect(withdrawals(turn)).toBe(1);
});

/** LM Studio's v0 rows as its 0.3.16 changelog adds `capabilities`: one model it parses tool calls for, one it does not. */
const NATIVE_TOOLS = "acme/tool-tuned-7b";
const NO_NATIVE_TOOLS = "acme/plain-7b";
const MLX_TOOLS = "mlx-community/tool-tuned-7b-4bit";
const LM_STUDIO_ROW = { object: "model", type: "llm", ["compatibility_type"]: "gguf", state: "loaded", ["max_context_length"]: 32_768 };
const LM_STUDIO_MODELS = {
  object: "list",
  data: [
    { ...LM_STUDIO_ROW, id: NATIVE_TOOLS, capabilities: ["tool_use"] },
    { ...LM_STUDIO_ROW, id: NO_NATIVE_TOOLS, capabilities: [] },
    { ...LM_STUDIO_ROW, id: MLX_TOOLS, ["compatibility_type"]: "mlx", capabilities: ["tool_use"] },
  ],
};
const LISTED = { object: "list", data: [NATIVE_TOOLS, NO_NATIVE_TOOLS, MLX_TOOLS].map((id) => ({ id, object: "model" })) };

async function sendOnLmStudio(model: string, ask?: TurnAsk): Promise<Sent> {
  return await sendOnLocal(LM_STUDIO_SERVER, model, ask);
}

/** One tool turn on a local server's chat route, as its catalog reads it. */
async function sendOnLocal(local: LocalServer, model: string, ask?: TurnAsk): Promise<Sent> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "Found it." }));
  await using root = await createServerHarness({
    providerFetch: (input, init) => {
      const request = new Request(input, init);
      const { pathname } = new URL(request.url);
      if (pathname.endsWith("/chat/completions")) {
        return server.execute(request);
      }
      const list = local.lists[pathname];
      return Promise.resolve(list === undefined ? new Response(null, { status: 404 }) : Response.json(list));
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: local.providerId,
    credentialId: null,
    baseUrl: RUNTIME_ENDPOINT,
    model,
    declared: local.declared,
  });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  return await turnOn(root, resolvedFor(resolved, "chat"), recorded, ask);
}

test("LM Studio sends the tools of a model its v0 list marks tool_use, and drops them for one it does not", async () => {
  const marked = await sendOnLmStudio(NATIVE_TOOLS);
  expect(marked.tools).toMatchObject({ parallel: false });
  expect(marked.body["tools"]).toEqual([expect.objectContaining({ type: "function" })]);
  expect(withdrawals(marked.turn)).toBe(0);

  const unmarked = await sendOnLmStudio(NO_NATIVE_TOOLS);
  expect(unmarked.tools).toBeUndefined();
  expect(unmarked.body["tools"]).toBeUndefined();
  expect(withdrawals(unmarked.turn)).toBe(1);
});

/** A forced or "none" choice the vendor's own API refuses, and what the turn sends in its place: `auto` over the same
 *  tools for a forced form, and no tools at all for "none". The vLLM rows are the controls: the same family's open
 *  checkpoint on a server that honours every form keeps the choice it was given. */
const CHOICES = [
  { provider: CUSTOM, model: "kimi-k2.6", choice: REQUIRED, sent: "auto" },
  { provider: CUSTOM, model: "kimi-k3.1-pro", choice: NAMED, sent: "auto" },
  { provider: CUSTOM, model: "kimi-k3.1-pro", choice: REQUIRED, sent: "required" },
  { provider: CUSTOM, model: "glm-5.1", choice: REQUIRED, sent: "auto" },
  { provider: CUSTOM, model: "glm-5.1", choice: NO_CALL, sent: undefined },
  { provider: CUSTOM, model: "glm-4.6", choice: REQUIRED, sent: "auto" },
  { provider: CUSTOM, model: "glm-4.7", choice: NO_CALL, sent: undefined },
  { provider: CUSTOM, model: "muse-spark-1.3", choice: NAMED, sent: "auto" },
  { provider: VLLM, model: "meta-models/muse-spark-open", choice: REQUIRED, sent: "required" },
  { provider: VLLM, model: "zai-org/GLM-4.6", choice: REQUIRED, sent: "required" },
] as const;

test.for(CHOICES)("$model on $provider sends a $choice.type choice as $sent", async ({ provider, model, choice, sent }) => {
  const { body } = await sendOn(provider, model, { toolChoice: choice });
  expect(body["tool_choice"]).toEqual(sent);
  expect(body["tools"] === undefined).toBe(sent === undefined);
});

test("Kimi K2.6 on a Custom endpoint gives a named choice up as auto even when the turn asks for no thinking", async () => {
  // The route spells no thinking off, so the model still thinks and a named choice would be the documented 400.
  const { body, turn } = await sendOn(CUSTOM, "kimi-k2.6", { toolChoice: NAMED, params: { effort: "none" } });
  expect(body["tool_choice"]).toBe("auto");
  expect(body["tools"]).toEqual([expect.objectContaining({ type: "function" })]);
  expect(turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.toolChoiceDowngraded)).toHaveLength(1);
});

/** LM Studio forces a tool call on its llama.cpp engine only, so a model its list runs on MLX sends `required` as `auto`. */
const LM_STUDIO_ENGINES = [
  { engine: "MLX", model: MLX_TOOLS, sent: "auto" },
  { engine: "llama.cpp", model: NATIVE_TOOLS, sent: "required" },
] as const;

test.for(LM_STUDIO_ENGINES)("LM Studio sends a required choice on its $engine engine as $sent", async ({ model, sent }) => {
  const { body } = await sendOnLmStudio(model, { toolChoice: REQUIRED });
  expect(body["tool_choice"]).toBe(sent);
  expect(body["tools"]).toEqual([expect.objectContaining({ type: "function" })]);
});

/** A local server as its catalog reads it: the row, the lists it answers, and the capability the connection declares. */
interface LocalServer {
  readonly providerId: ProviderId;
  readonly lists: Readonly<Record<string, unknown>>;
  readonly declared: DeclaredCapability;
}

const LM_STUDIO_SERVER: LocalServer = {
  providerId: LM_STUDIO,
  lists: { "/v1/models": LISTED, "/api/v0/models": LM_STUDIO_MODELS },
  declared: declaredCapabilitySchema.parse({ kind: "generation" }),
};

/** The body a Messages turn on `model` sent to `server` under `toolChoice`. */
async function messagesBodyOn(server: LocalServer, model: string, toolChoice: ToolChoice): Promise<RecordedRequest["body"]> {
  const recorded: RecordedRequest[] = [];
  await using root = await createServerHarness({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      const { pathname } = new URL(request.url);
      if (pathname.endsWith("/messages")) {
        recorded.push(await recordRequest(request));
        return anthropicSse(anthropicTextReply(model, "Found it."));
      }
      const list = server.lists[pathname];
      return list === undefined ? new Response(null, { status: 404 }) : Response.json(list);
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: server.providerId,
    credentialId: null,
    baseUrl: RUNTIME_ENDPOINT,
    model,
    api: "anthropic-messages",
    declared: server.declared,
  });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(resolvedFor(resolved, "chat")),
    signal: new AbortController().signal,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    tools: [LOOKUP],
    toolChoice,
  });
  const [sent] = recorded;
  if (sent === undefined || recorded.length !== 1) {
    throw new Error(`expected one Messages request, got ${String(recorded.length)}`);
  }
  return sent.body;
}

/** The Messages route forces a call where the engine does: `any` on llama.cpp, and `auto` on MLX, which forces none. */
const LM_STUDIO_MESSAGES = [
  { engine: "MLX", model: MLX_TOOLS, sent: { type: "auto" } },
  { engine: "llama.cpp", model: NATIVE_TOOLS, sent: { type: "any" } },
] as const;

test.for(LM_STUDIO_MESSAGES)("LM Studio's Messages route sends a required choice on its $engine engine as $sent.type", async ({ model, sent }) => {
  expect((await messagesBodyOn(LM_STUDIO_SERVER, model, REQUIRED))["tool_choice"]).toEqual(sent);
});

/** KoboldCpp's list states `none` as not carried for its chat route, while its Messages route empties the tools for
 *  `none` on every launch: a chat-route fact, not the engine's, so the Messages route keeps its own form. */
const KOBOLDCPP_SERVER: LocalServer = {
  providerId: providerIdSchema.parse("koboldcpp"),
  lists: {
    "/v1/models": { object: "list", data: [{ id: "koboldcpp/witness", object: "model" }] },
    "/api/extra/version": { result: "KoboldCpp", version: "1.100", llm: true },
  },
  declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { tools: { parallel: false } } }),
};

test("KoboldCpp's Messages route sends a none choice as none over the chat route's refusal of it", async () => {
  const body = await messagesBodyOn(KOBOLDCPP_SERVER, "koboldcpp/witness", NO_CALL);
  expect(body["tool_choice"]).toEqual({ type: "none" });
  expect(body["tools"]).toEqual([expect.objectContaining({ name: LOOKUP.name })]);
});

/** A Messages route carries a named choice only where its `toolChoiceForms` list it. LM Studio's lists `required` alone, so
 *  a named choice goes out as `auto`; a connection that declares the route carries `named` sends it. */
const LM_STUDIO_CARRYING_NAMED: LocalServer = {
  ...LM_STUDIO_SERVER,
  declared: declaredCapabilitySchema.parse({
    kind: "generation",
    routes: [{ route: { wire: "anthropic-messages", api: "anthropic-messages", path: null }, features: { toolChoiceForms: ["required", "named"] } }],
  }),
};

test("LM Studio's Messages route sends a named choice as auto, and as that tool once the route is declared to carry it", async () => {
  expect((await messagesBodyOn(LM_STUDIO_SERVER, NATIVE_TOOLS, NAMED))["tool_choice"]).toEqual({ type: "auto" });
  expect((await messagesBodyOn(LM_STUDIO_CARRYING_NAMED, NATIVE_TOOLS, NAMED))["tool_choice"]).toEqual({ type: "tool", name: LOOKUP.name });
});

/** A named choice on a chat route follows what the server's list says it forces: KoboldCpp's states no form, and LM Studio's
 *  MLX engine forces no call, so each sends the choice as `auto`. */
const CHAT_NAMED = [
  { server: "KoboldCpp", local: KOBOLDCPP_SERVER, model: "koboldcpp/witness", sent: "auto" },
  { server: "LM Studio's MLX engine", local: LM_STUDIO_SERVER, model: MLX_TOOLS, sent: "auto" },
  // The control: the same server's llama.cpp model states no such limit, so the choice is not what downgrades it.
  { server: "LM Studio's llama.cpp engine", local: LM_STUDIO_SERVER, model: NATIVE_TOOLS, sent: { type: "function", function: { name: LOOKUP.name } } },
] as const;

test.for(CHAT_NAMED)("$server sends a named choice on its chat route as $sent", async ({ local, model, sent }) => {
  const { body } = await sendOnLocal(local, model, { toolChoice: NAMED });
  expect(body["tool_choice"]).toEqual(sent);
  expect(body["tools"]).toEqual([expect.objectContaining({ type: "function" })]);
});

/** A form the connection declares carried stays carried over the server's list stating it not carried: the list is a guess about
 *  the server, the declaration is the owner's word about their box. */
const KOBOLDCPP_DECLARING_CHOICES: LocalServer = {
  ...KOBOLDCPP_SERVER,
  declared: declaredCapabilitySchema.parse({
    kind: "generation",
    generation: { tools: { parallel: false, requiredChoice: true, namedChoice: true, noneChoice: true } },
  }),
};

const DECLARED_CHOICES = [
  { choice: REQUIRED, sent: "required" },
  { choice: NAMED, sent: { type: "function", function: { name: LOOKUP.name } } },
  { choice: NO_CALL, sent: "none" },
] as const;

test.for(DECLARED_CHOICES)("KoboldCpp with the $choice.type choice declared carried sends it as $sent", async ({ choice, sent }) => {
  const { body } = await sendOnLocal(KOBOLDCPP_DECLARING_CHOICES, "koboldcpp/witness", { toolChoice: choice });
  expect(body["tool_choice"]).toEqual(sent);
  expect(body["tools"]).toEqual([expect.objectContaining({ type: "function" })]);
});

test("LM Studio's Messages route, which lists `required` alone, withdraws the tools for a none choice", async () => {
  const body = await messagesBodyOn(LM_STUDIO_SERVER, NATIVE_TOOLS, NO_CALL);
  expect(body["tool_choice"]).toBeUndefined();
  expect(body["tools"]).toBeUndefined();
});
