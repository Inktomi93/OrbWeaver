// What the three routers serve a model with, where their lists and the model's author disagree. Meta's hosted Muse
// models take only an automatic tool choice on OpenRouter and NanoGPT, whatever OpenRouter's upstream list claims, and
// Mistral Large 4 refuses effort none there, so its off turn runs at the lowest level it takes. Grok calls tools in
// parallel on each router. A NanoGPT or LiteRouter list row whose structured_output is false offers no schema output
// unless a probe measured the route serving one, and a NanoGPT row with no output cap takes the author's. MiniMax M4
// replays its reasoning where the route forwards it, three Qwen ids take Alibaba's explicit cache on OpenRouter, and Hermes 4
// 405B reasons there only as untagged reply text, so the route never turns its reasoning on.
// @subject packages/inference/src/capability/sources/measured/openrouter.ts
// @subject packages/inference/src/capability/sources/curated/qwen.ts
// @subject packages/inference/src/capability/sources/measured/nanogpt.ts
// @subject packages/inference/src/capability/sources/measured/literouter.ts
// @subject packages/inference/src/capability/sources/advertised/openai-compat.ts
// @subject packages/inference/src/catalog/endpoint.ts
// Model ids: each row is the router's own listing for one named model where the list and the author disagree, so the earlier ids (gemini-2.5-flash, qwen3.5-plus, kimi-k2.7-code) stay beside the current ones.

import type { GenerationCapability, ProviderId } from "@orb/contracts/inference";
import { LITEROUTER_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ChatRequest, ChatTool } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, resolvedFor, transcriptConnection } from "@orb/testkit/node/helpers";
import type { RecordedModel } from "../catalog/openrouter-upstreams.fixtures.ts";
import { routerHost } from "../catalog/openrouter-upstreams.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

type ToolChoice = NonNullable<Extract<ChatRequest, { readonly history: unknown }>["toolChoice"]>;

const OPENROUTER: ProviderId = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const NANOGPT: ProviderId = providerIdSchema.parse(NANOGPT_PROVIDER_ID);
const LITEROUTER: ProviderId = providerIdSchema.parse(LITEROUTER_PROVIDER_ID);

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Look it up." }] };
const LOOKUP: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look up a fact",
  inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
};
const REQUIRED: ToolChoice = { type: "required" };
const THINKING_OFF = { effort: "none" } satisfies UserIntent;

const CHOICE_FORMS = { none: true, auto: true, required: true, function: true };
const TOOL_PARAMETERS = ["max_tokens", "temperature", "tools", "tool_choice", "reasoning", "include_reasoning", "response_format", "structured_outputs"];

/** An OpenRouter catalog row in the live shape, trimmed, with one upstream that lists every choice form as tested. */
function routerModel(id: string, reasoning: Readonly<Record<string, unknown>>): RecordedModel {
  return {
    row: {
      id,
      name: id,
      ["context_length"]: 1_048_576,
      architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
      ["supported_parameters"]: TOOL_PARAMETERS,
      ["top_provider"]: { ["context_length"]: 1_048_576, ["max_completion_tokens"]: 262_144, ["is_moderated"]: false },
      reasoning,
    },
    endpoints: [
      {
        ["provider_name"]: "Upstream",
        tag: "upstream",
        status: 0,
        ["context_length"]: 1_048_576,
        ["supported_parameters"]: TOOL_PARAMETERS,
        ["supports_tool_choice"]: CHOICE_FORMS,
      },
    ],
  };
}

// The live rows' reasoning objects (GET /api/v1/models, docs/law/model-matrix-open-families-2.md, Thinking).
const MUSE_SPARK = routerModel("meta/muse-spark-1.3", {
  mandatory: true,
  ["supported_efforts"]: ["max", "xhigh", "high", "medium", "low", "minimal"],
  ["default_effort"]: "medium",
});
const MISTRAL_LARGE_4 = routerModel("mistralai/mistral-large-4-0", {
  mandatory: false,
  ["default_enabled"]: true,
  ["supported_efforts"]: ["high", "none"],
  ["default_effort"]: "high",
});
const GROK_4_7 = routerModel("x-ai/grok-4.7", {
  mandatory: true,
  ["default_enabled"]: true,
  ["supported_efforts"]: ["xhigh", "high", "medium", "low"],
  ["default_effort"]: "high",
});

const MANDATORY_HIGH = { mandatory: true, ["supported_efforts"]: ["high"], ["default_effort"]: "high" };
const HYBRID = { mandatory: false, ["supported_efforts"]: null };
const HERMES = { mandatory: false, ["supported_efforts"]: ["xhigh", "high", "medium", "low", "minimal", "none"], ["default_effort"]: "medium" };

/** The three Qwen ids Alibaba serves explicit caching for, and a snapshot OpenRouter's caching page excludes. */
const QWEN_CACHED = ["qwen/qwen4-max", "qwen/qwen3.7-plus", "qwen/qwen3.8-flash"] as const;
const QWEN_SNAPSHOT = "qwen/qwen3.5-plus-02-15";
const GEMINI_ON_OPENROUTER = ["google/gemini-2.5-flash", "google/gemini-3.1-pro-preview", "google/gemini-3.8-flash"] as const;

const OPENAI_CHAT_ON_OPENROUTER = ["openai/gpt-4o", "openai/gpt-4.1-mini"] as const;

const ROUTER_MODELS = [
  MUSE_SPARK,
  MISTRAL_LARGE_4,
  GROK_4_7,
  routerModel("minimax/minimax-m4", MANDATORY_HIGH),
  routerModel("moonshotai/kimi-k2.7-code", MANDATORY_HIGH),
  routerModel("xiaomi/mimo-v2.6-flash", HYBRID),
  routerModel("nousresearch/hermes-4-405b", HERMES),
  ...["z-ai/glm-5.4", "tencent/hy4", "deepseek/deepseek-v4-pro", ...GEMINI_ON_OPENROUTER].map((id) => routerModel(id, HYBRID)),
  routerModel("minimax/minimax-m3", MANDATORY_HIGH),
  ...[...QWEN_CACHED, QWEN_SNAPSHOT, "qwen/qwen3.8-27b"].map((id) => routerModel(id, HYBRID)),
  ...OPENAI_CHAT_ON_OPENROUTER.map((id) => routerModel(id, HYBRID)),
];

interface Turn {
  readonly body: RecordedRequest["body"];
  readonly generation: GenerationCapability;
  readonly warnings: readonly string[];
}

interface Ask {
  readonly toolChoice?: ToolChoice;
  readonly params?: UserIntent;
}

/** One tool turn on a `provider` connection to `model`, the router's lists answered by `lists`, through the real resolver
 *  and executor: the body the chat route received and the capability the turn resolved. */
async function turnOn(provider: ProviderId, model: string, lists: typeof fetch, { toolChoice = { type: "auto" }, params = {} }: Ask = {}): Promise<Turn> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "Found it." }));
  await using root = await createRuntimeRoot({
    providerFetch: (input, init) => {
      const request = new Request(input, init);
      return new URL(request.url).pathname.endsWith("/chat/completions") ? server.execute(request) : lists(request);
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: provider, credentialId: credential.id, baseUrl: null, model });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  const warnings: string[] = [];
  await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(resolvedFor(resolved, "chat")),
    signal: new AbortController().signal,
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    tools: [LOOKUP],
    toolChoice,
    onEvent: (event) => {
      if (event.kind === "warning") {
        warnings.push(event.code);
      }
    },
  });
  const [sent] = recorded;
  if (sent === undefined || resolved.capability.kind !== "generation") {
    throw new Error("the turn reached no endpoint, or resolved no generation model");
  }
  return { body: sent.body, generation: resolved.capability.generation, warnings };
}

const routerLists: typeof fetch = (input, init) => routerHost(ROUTER_MODELS).fetch(input, init);

/** A NanoGPT detailed-list row in the live shape (GET /api/v1/models?detailed=true), trimmed. */
function nanoRow(
  id: string,
  fields: { readonly output?: number | null; readonly structured?: boolean; readonly efforts?: readonly string[] } = {},
): Readonly<Record<string, unknown>> {
  return {
    id,
    object: "model",
    ["context_length"]: 1_048_576,
    ["max_output_tokens"]: fields.output ?? null,
    capabilities: { vision: false, reasoning: true, ["tool_calling"]: true, ["parallel_tool_calls"]: false, ["structured_output"]: fields.structured ?? true },
    ["reasoning_efforts"]: fields.efforts ?? ["low", "high", "max"],
  };
}

// The live list's rows for the models these cases read (docs/law/model-matrix-open-families.md, Limits and Structured
// output): six with no output cap, and the two Qwen rows that state no structured output.
const NANO_LIST = {
  object: "list",
  data: [
    nanoRow("meta/muse-spark-1.3", { efforts: ["minimal", "low", "medium", "high", "xhigh"] }),
    ...["z-ai/glm-5.4", "xiaomi/mimo-v2.6-flash", "tencent/hy4", "minimax/minimax-m3", "deepseek/deepseek-v4-flash"].map((id) =>
      nanoRow(id, { efforts: ["low", "high"] }),
    ),
    nanoRow("meta/muse-ember", { efforts: ["minimal", "low", "medium", "high", "xhigh", "max"] }),
    nanoRow("moonshotai/kimi-k3"),
    nanoRow("moonshotai/kimi-k3.1-pro"),
    nanoRow("x-ai/grok-4.7", { efforts: ["low", "medium", "high", "xhigh"] }),
    nanoRow("x-ai/grok-4.3", { efforts: ["none", "low", "medium", "high", "xhigh"] }),
    nanoRow("qwen/qwen4-35b-a3b", { output: 32_768, structured: false, efforts: ["none", "low", "medium", "high"] }),
    nanoRow("qwen/qwen3.7-plus", { output: 65_536, structured: false, efforts: ["none", "high"] }),
    nanoRow("minimax/minimax-m4", { output: 524_288, structured: false, efforts: ["low", "medium", "high", "xhigh", "max"] }),
    nanoRow("moonshotai/kimi-k2.7-code", { output: 65_536, efforts: [] }),
  ],
};

/** A LiteRouter list row in the live shape, trimmed: a `:full-context` chat row that states its structured output. */
function liteRow(id: string, structured: boolean): Readonly<Record<string, unknown>> {
  return {
    id,
    object: "model",
    type: "chat",
    variant: "full-context",
    ["context_window"]: 1_048_576,
    ["max_output_tokens"]: 131_072,
    capabilities: { tools: true, reasoning: true, ["structured_output"]: structured },
    ["capability_details"]: { reasoning: { status: "supported" } },
    ["supported_parameters"]: ["max_tokens", "reasoning_effort", "tool_choice", "tools"],
    endpoints: { ["chat_completions"]: { status: "supported", path: "/v1/chat/completions" } },
  };
}

const LITE_LIST = {
  object: "list",
  data: [
    liteRow("kimi-k3:full-context", false),
    liteRow("qwen3.8-27b:full-context", false),
    liteRow("qwen3.8-flash:full-context", true),
    liteRow("grok-4.7:full-context", true),
    liteRow("grok-4.3:full-context", true),
    liteRow("glm-5.4:full-context", false),
    liteRow("glm-5.3-flash:full-context", false),
    liteRow("minimax-m4:full-context", false),
    liteRow("kimi-k2.7-code:full-context", true),
    liteRow("hy4:full-context", false),
    liteRow("hy4-flash:full-context", false),
    liteRow("minimax-m3.1-flash:full-context", false),
  ],
};

function listAnswer(list: unknown): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    return Promise.resolve(Response.json(pathname.endsWith("/models") ? list : { object: "list", data: [] }));
  };
}

const nanoLists = listAnswer(NANO_LIST);
const liteLists = listAnswer(LITE_LIST);

/** Each router's Muse id and the list that serves it: the forced choice reaches the model as `auto` on both. */
const MUSE_ROUTES = [
  { route: "OpenRouter", provider: OPENROUTER, model: "meta/muse-spark-1.3", lists: routerLists },
  { route: "NanoGPT", provider: NANOGPT, model: "meta/muse-spark-1.3", lists: nanoLists },
  { route: "NanoGPT", provider: NANOGPT, model: "meta/muse-ember", lists: nanoLists },
] as const;

test.for(MUSE_ROUTES)("$model on $route sends a required tool choice as auto", async ({ provider, model, lists }) => {
  const { body, generation } = await turnOn(provider, model, lists, { toolChoice: REQUIRED });
  expect(body["tool_choice"]).toBe("auto");
  expect(body["tools"]).toEqual([expect.objectContaining({ type: "function" })]);
  expect(generation.tools).toMatchObject({ requiredChoice: false, namedChoice: false, noneChoice: false });
});

test("Grok 4.7 on OpenRouter keeps a required choice, the control for the Muse rows", async () => {
  const { body } = await turnOn(OPENROUTER, "x-ai/grok-4.7", routerLists, { toolChoice: REQUIRED });
  expect(body["tool_choice"]).toBe("required");
});

test("Mistral Large 4 on OpenRouter runs an off turn at low, and offers low, medium and high", async () => {
  const { body, generation, warnings } = await turnOn(OPENROUTER, "mistralai/mistral-large-4-0", routerLists, { params: THINKING_OFF });
  expect(body["reasoning"]).toEqual({ effort: "low" });
  expect(warnings).toContain(WARNING_CODE.reasoningMandatoryClamp);
  expect(generation.reasoning).toMatchObject({ mandatory: true, effortLevels: ["low", "medium", "high"] });
});

/** Grok called both tools in one turn on every router. NanoGPT ignored `parallel_tool_calls: false` for Grok 4.7 alone,
 *  and LiteRouter for Grok 4.3 alone (`docs/law/nanogpt-api-surface.md`, `docs/law/literouter-api-surface.md`, Probe log). */
const GROK_ROUTES = [
  { route: "OpenRouter", provider: OPENROUTER, model: "x-ai/grok-4.7", lists: routerLists, control: true },
  { route: "LiteRouter", provider: LITEROUTER, model: "grok-4.7:full-context", lists: liteLists, control: true },
  { route: "LiteRouter", provider: LITEROUTER, model: "grok-4.3:full-context", lists: liteLists, control: false },
  { route: "NanoGPT", provider: NANOGPT, model: "x-ai/grok-4.7", lists: nanoLists, control: false },
  { route: "NanoGPT", provider: NANOGPT, model: "x-ai/grok-4.3", lists: nanoLists, control: true },
] as const;

test.for(GROK_ROUTES)("$model on $route calls tools in parallel, at most 1000 per turn", async ({ provider, model, lists, control }) => {
  const { body, generation } = await turnOn(provider, model, lists, { params: { advanced: { parallelToolCalls: false } } });
  expect(generation.tools?.parallel).toBe(true);
  expect(generation.maxToolDefinitions).toBe(1000);
  // A switch that reaches the model rides; one the router drops is never sent.
  expect(body["parallel_tool_calls"]).toEqual(control ? false : undefined);
});

/** The tool caps the authors state for the families the matrix marks missing. */
const TOOL_CAPS = [
  { route: "OpenRouter", provider: OPENROUTER, model: "mistralai/mistral-large-4-0", lists: routerLists, cap: 128 },
  { route: "LiteRouter", provider: LITEROUTER, model: "qwen3.8-flash:full-context", lists: liteLists, cap: undefined },
] as const;

test.for(TOOL_CAPS)("$model on $route carries its author's tool cap", async ({ provider, model, lists, cap }) => {
  const { generation } = await turnOn(provider, model, lists);
  expect(generation.maxToolDefinitions).toBe(cap);
});

// OpenAI refuses past 128 tool definitions whoever fronts it, so a router's openai/ chat id carries the ceiling on every
// route the connection offers, and is refused locally rather than upstream.
test.for(OPENAI_CHAT_ON_OPENROUTER)("%s on OpenRouter carries OpenAI's 128-tool ceiling on every route", async (model) => {
  await using root = await createRuntimeRoot({ providerFetch: (input, init) => routerLists(new Request(input, init)) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: OPENROUTER, credentialId: credential.id, baseUrl: null, model });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  const chat = resolvedFor(resolved, "chat");
  const caps = (chat.routes ?? [chat]).map((route) =>
    route.capability.kind === "generation" ? route.capability.generation.maxToolDefinitions : "not generation",
  );
  expect(caps.length).toBeGreaterThan(0);
  expect(caps).toEqual(caps.map(() => 128));
});

// NanoGPT answers a 129th tool on these ids with its own 400 `too_many_tools` (probed 2026-12-09: 129 refused, 128 served), so
// they carry OpenAI's ceiling. LiteRouter served 129 tools on gpt-4o and gpt-4o-mini:payg, so it states none.
test.for(["openai/gpt-4o", "openai/gpt-4.1"])("%s on NanoGPT carries the 128-tool ceiling NanoGPT enforces", async (model) => {
  const list = { object: "list", data: [nanoRow(model)] };
  const { generation } = await turnOn(NANOGPT, model, listAnswer(list));
  expect(generation.maxToolDefinitions).toBe(128);
});

test("GLM on NanoGPT carries Z.ai's 128-tool cap", async () => {
  const list = { object: "list", data: [nanoRow("z-ai/glm-5.4")] };
  const { generation } = await turnOn(NANOGPT, "z-ai/glm-5.4", listAnswer(list));
  expect(generation.maxToolDefinitions).toBe(128);
});

/** A list row that says no structured output, and the routes a probe measured serving a schema anyway. */
const STRUCTURED = [
  { route: "NanoGPT", provider: NANOGPT, model: "qwen/qwen4-35b-a3b", lists: nanoLists, structured: [] },
  { route: "NanoGPT", provider: NANOGPT, model: "qwen/qwen3.7-plus", lists: nanoLists, structured: ["schema"] },
  { route: "LiteRouter", provider: LITEROUTER, model: "qwen3.8-27b:full-context", lists: liteLists, structured: [] },
  { route: "LiteRouter", provider: LITEROUTER, model: "kimi-k3:full-context", lists: liteLists, structured: ["schema"] },
  { route: "LiteRouter", provider: LITEROUTER, model: "qwen3.8-flash:full-context", lists: liteLists, structured: ["schema"] },
  { route: "LiteRouter", provider: LITEROUTER, model: "glm-5.4:full-context", lists: liteLists, structured: ["schema"] },
  // GLM 5.3 Flash and MiniMax M4 answered a strict schema with keys outside it, and NanoGPT answered M4's with a 503.
  { route: "LiteRouter", provider: LITEROUTER, model: "glm-5.3-flash:full-context", lists: liteLists, structured: [] },
  { route: "LiteRouter", provider: LITEROUTER, model: "minimax-m4:full-context", lists: liteLists, structured: [] },
  { route: "NanoGPT", provider: NANOGPT, model: "minimax/minimax-m4", lists: nanoLists, structured: [] },
  { route: "LiteRouter", provider: LITEROUTER, model: "hy4:full-context", lists: liteLists, structured: ["schema"] },
  // Hy4 Flash and MiniMax M3.1 Flash answered the same strict schema with keys outside it.
  { route: "LiteRouter", provider: LITEROUTER, model: "hy4-flash:full-context", lists: liteLists, structured: [] },
  { route: "LiteRouter", provider: LITEROUTER, model: "minimax-m3.1-flash:full-context", lists: liteLists, structured: [] },
] as const;

test.for(STRUCTURED)("$model on $route offers structured output $structured", async ({ provider, model, lists, structured }) => {
  const { generation } = await turnOn(provider, model, lists);
  expect(generation.output.structured).toEqual(structured);
});

/** The six NanoGPT rows with no output cap, and the cap each author states: Kimi's `max_completion_tokens` ceiling, and
 *  the window for Muse Spark and Grok, whose APIs bound output only by it; Muse Ember's is the two other routers' lists. */
const OUTPUT_CAPS = [
  { model: "moonshotai/kimi-k3", cap: 1_048_576 },
  { model: "moonshotai/kimi-k3.1-pro", cap: 1_048_576 },
  { model: "meta/muse-spark-1.3", cap: 1_048_576 },
  { model: "meta/muse-ember", cap: 524_288 },
  { model: "x-ai/grok-4.7", cap: 500_000 },
  { model: "x-ai/grok-4.3", cap: 1_000_000 },
] as const;

test.for(OUTPUT_CAPS)("$model on NanoGPT caps its output at $cap", async ({ model, cap }) => {
  const { generation } = await turnOn(NANOGPT, model, nanoLists);
  expect(generation.output.maxTokens).toEqual({ min: 1, max: cap });
});

test("a NanoGPT row that states its own output cap keeps it over the author's", async () => {
  const { generation } = await turnOn(NANOGPT, "qwen/qwen4-35b-a3b", nanoLists);
  expect(generation.output.maxTokens).toEqual({ min: 1, max: 32_768 });
});

/** A padded reasoning on the assistant tool-call row grew the prompt on OpenRouter and NanoGPT; LiteRouter drops a
 *  replayed reasoning for every family, so M4 there keeps none. */
const REPLAYED = [
  { route: "OpenRouter", provider: OPENROUTER, model: "minimax/minimax-m4", lists: routerLists, forwards: true },
  { route: "OpenRouter", provider: OPENROUTER, model: "moonshotai/kimi-k2.7-code", lists: routerLists, forwards: true },
  { route: "NanoGPT", provider: NANOGPT, model: "moonshotai/kimi-k2.7-code", lists: nanoLists, forwards: true },
  { route: "NanoGPT", provider: NANOGPT, model: "minimax/minimax-m4", lists: nanoLists, forwards: true },
  { route: "LiteRouter", provider: LITEROUTER, model: "minimax-m4:full-context", lists: liteLists, forwards: false },
  { route: "OpenRouter", provider: OPENROUTER, model: "z-ai/glm-5.4", lists: routerLists, forwards: true },
  { route: "OpenRouter", provider: OPENROUTER, model: "minimax/minimax-m3", lists: routerLists, forwards: true },
  { route: "OpenRouter", provider: OPENROUTER, model: "xiaomi/mimo-v2.6-flash", lists: routerLists, forwards: true },
  { route: "OpenRouter", provider: OPENROUTER, model: "tencent/hy4", lists: routerLists, forwards: true },
  { route: "OpenRouter", provider: OPENROUTER, model: "deepseek/deepseek-v4-pro", lists: routerLists, forwards: true },
  { route: "NanoGPT", provider: NANOGPT, model: "z-ai/glm-5.4", lists: nanoLists, forwards: true },
  { route: "NanoGPT", provider: NANOGPT, model: "xiaomi/mimo-v2.6-flash", lists: nanoLists, forwards: true },
  { route: "NanoGPT", provider: NANOGPT, model: "tencent/hy4", lists: nanoLists, forwards: true },
  { route: "NanoGPT", provider: NANOGPT, model: "minimax/minimax-m3", lists: nanoLists, forwards: true },
  // NanoGPT dropped a replayed DeepSeek V4 reasoning (ng-deepseek-v4-flash-replay), so it states none there.
  { route: "NanoGPT", provider: NANOGPT, model: "deepseek/deepseek-v4-flash", lists: nanoLists, forwards: false },
] as const;

test.for(REPLAYED)("$model on $route replays its reasoning as text: $forwards", async ({ provider, model, lists, forwards }) => {
  const { generation } = await turnOn(provider, model, lists);
  expect(generation.reasoning.replay === "text").toBe(forwards);
});

test.for(QWEN_CACHED)("%s on OpenRouter takes Alibaba's explicit cache breakpoints", async (model) => {
  const { generation } = await turnOn(OPENROUTER, model, routerLists);
  expect(generation.turns).toMatchObject({ explicitPromptCache: true, promptCacheFormat: "cache-control", fixedCacheTtl: "5m" });
  // Control: a snapshot id, which OpenRouter's caching page excludes, states none.
  const snapshot = await turnOn(OPENROUTER, QWEN_SNAPSHOT, routerLists);
  expect(snapshot.generation.turns?.explicitPromptCache).toBe(false);
});

/** Each answered a two-tool ask with both calls in one turn; the list names no `parallel_tool_calls` for any. */
const PARALLEL_ON_OPENROUTER = ["qwen/qwen4-max", "qwen/qwen3.8-flash", "qwen/qwen3.8-27b", "qwen/qwen3.7-plus", "mistralai/mistral-large-4-0"] as const;

test.for(PARALLEL_ON_OPENROUTER)("%s on OpenRouter calls tools in parallel", async (model) => {
  const { generation } = await turnOn(OPENROUTER, model, routerLists);
  expect(generation.tools?.parallel).toBe(true);
});

test("Muse Spark on OpenRouter keeps the list's serial tools, the control for the parallel rows", async () => {
  const { generation } = await turnOn(OPENROUTER, "meta/muse-spark-1.3", routerLists);
  expect(generation.tools?.parallel).toBe(false);
});

/** The LiteRouter models that refused or ignored an off turn, so it runs at the lowest level instead. */
const ALWAYS_REASONS = ["kimi-k2.7-code:full-context", "minimax-m4:full-context"] as const;

test.for(ALWAYS_REASONS)("%s on LiteRouter runs an off turn at its lowest level", async (model) => {
  const { body, generation, warnings } = await turnOn(LITEROUTER, model, liteLists, { params: THINKING_OFF });
  expect(generation.reasoning.mandatory).toBe(true);
  expect(body["reasoning_effort"]).toBe("low");
  expect(warnings).toContain(WARNING_CODE.reasoningMandatoryClamp);
});

test("Kimi K2.7 Code on NanoGPT states that it always reasons, over a list that names no levels", async () => {
  const { generation } = await turnOn(NANOGPT, "moonshotai/kimi-k2.7-code", nanoLists);
  expect(generation.reasoning.mandatory).toBe(true);
});

test("Muse Spark 1.3 on NanoGPT offers max, which its list omits", async () => {
  const { generation } = await turnOn(NANOGPT, "meta/muse-spark-1.3", nanoLists);
  expect(generation.reasoning.effortLevels).toContain("max");
});

// The trimmed list rows name `temperature` and no `top_p`, so temperature is the knob these cases can watch.
const SAMPLED = { temperature: 0.3 } satisfies UserIntent;

/** A thinking turn on these ran at the author's fixed temperature: three calls at 0 gave three replies. */
test.for(["minimax/minimax-m4", "xiaomi/mimo-v2.6-flash"])("%s on OpenRouter drops temperature from a thinking turn", async (model) => {
  const { body, warnings } = await turnOn(OPENROUTER, model, routerLists, { params: { ...SAMPLED, effort: "high" } });
  expect(body).not.toHaveProperty("temperature");
  expect(warnings).toContain(WARNING_CODE.samplingKnobDropped);
});

test("MiMo V2.6 Flash on OpenRouter sends temperature on a turn with thinking off", async () => {
  const { body } = await turnOn(OPENROUTER, "xiaomi/mimo-v2.6-flash", routerLists, { params: { ...SAMPLED, effort: "none" } });
  expect(body).toMatchObject({ temperature: 0.3 });
});

/** Hermes 4 405B's upstream returns a reasoning turn's thought as untagged reply text, so the route never turns it on. */
test("Hermes 4 405B on OpenRouter sends no reasoning, so its reply holds none, and a stated effort drops by name", async () => {
  const { body, generation, warnings } = await turnOn(OPENROUTER, "nousresearch/hermes-4-405b", routerLists, { params: { effort: "high" } });
  expect(generation.reasoning.enabled).toBe(false);
  expect(body).not.toHaveProperty("reasoning");
  expect(warnings).toContain(WARNING_CODE.effortDropped);
  // An unset effort is no ask, so it drops nothing and says nothing.
  expect((await turnOn(OPENROUTER, "nousresearch/hermes-4-405b", routerLists)).warnings).not.toContain(WARNING_CODE.effortDropped);
  // The control: a hybrid model on the same lists sends the effort the turn asked for.
  const mimo = await turnOn(OPENROUTER, "xiaomi/mimo-v2.6-flash", routerLists, { params: { effort: "high" } });
  expect(mimo.body).toMatchObject({ reasoning: { effort: "high" } });
  expect(mimo.warnings).not.toContain(WARNING_CODE.effortDropped);
});

test("Gemini on OpenRouter takes cache-control markers for five minutes, with 2.5 Flash's lower minimum", async () => {
  const cells: Record<string, unknown> = {};
  for (const model of GEMINI_ON_OPENROUTER) {
    const turns = (await turnOn(OPENROUTER, model, routerLists)).generation.turns;
    cells[model] = { format: turns?.promptCacheFormat, ttl: turns?.fixedCacheTtl, minimum: turns?.cacheMinTokens };
  }
  expect(cells).toEqual({
    ["google/gemini-2.5-flash"]: { format: "cache-control", ttl: "5m", minimum: 1024 },
    ["google/gemini-3.1-pro-preview"]: { format: "cache-control", ttl: "5m", minimum: 4096 },
    ["google/gemini-3.8-flash"]: { format: "cache-control", ttl: "5m", minimum: 4096 },
  });
});

test("Gemini 2.5 Flash and 3.1 Pro Preview continue a trailing turn on OpenRouter, and 3.1 Pro and 3.8 Flash call tools in parallel", async () => {
  const cells: Record<string, unknown> = {};
  for (const model of GEMINI_ON_OPENROUTER) {
    const { generation } = await turnOn(OPENROUTER, model, routerLists);
    cells[model] = { prefill: generation.turns?.assistantPrefill, parallel: generation.tools?.parallel };
  }
  expect(cells).toEqual({
    ["google/gemini-2.5-flash"]: { prefill: true, parallel: false },
    ["google/gemini-3.1-pro-preview"]: { prefill: true, parallel: true },
    ["google/gemini-3.8-flash"]: { prefill: false, parallel: true },
  });
});

test("Grok 4.7 on OpenRouter sends a max effort as the top level it lists, and says so", async () => {
  const { body, generation, warnings } = await turnOn(OPENROUTER, "x-ai/grok-4.7", routerLists, { params: { effort: "max" } });
  expect(generation.reasoning.effortLevels?.at(-1)).toBe("xhigh");
  expect(body["reasoning"]).toEqual({ effort: "xhigh" });
  expect(warnings).toContain(WARNING_CODE.effortClamped);
  // Control: a model that lists max takes it without a warning, spelled as OpenRouter's top word.
  const listed = await turnOn(OPENROUTER, "deepseek/deepseek-v4-pro", routerLists, { params: { effort: "max" } });
  expect(listed.body["reasoning"]).toEqual({ effort: "xhigh" });
  expect(listed.warnings).not.toContain(WARNING_CODE.effortClamped);
});

test("Grok 4.7 on OpenRouter asks the router not to return its reasoning when the preset hides it", async () => {
  const hidden = await turnOn(OPENROUTER, "x-ai/grok-4.7", routerLists, { params: { effort: "high", thinkingDisplay: "omitted" } });
  expect(hidden.body["reasoning"]).toEqual({ effort: "high", exclude: true });
  expect(hidden.warnings).not.toContain(WARNING_CODE.displayDropped);
  // Control: a preset that hides nothing sends no exclude.
  expect((await turnOn(OPENROUTER, "x-ai/grok-4.7", routerLists, { params: { effort: "high" } })).body["reasoning"]).toEqual({ effort: "high" });
});
