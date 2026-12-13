// A chat on a route whose model takes its plain thinking back carries turn one's thinking into turn two, and a chat moved
// to a route that replays only signed thinking sends that stored plain thinking nowhere.
// @subject packages/server/src/domain/chat/engine/pipeline.ts
// @subject packages/server/src/domain/chat/substrate/wire-history.ts
// @subject packages/inference/src/contract/chat.ts
import { spawn } from "node:child_process";
import type { ProviderId } from "@orb/contracts/inference";
import { NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema, pluginToolWireName } from "@orb/contracts/plugin";
import { makePromptConfig, nonEmpty, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createChatRoot, makePluginBundle, SECRET_BOX_TEST_KEY, seedInstalledPlugin, seedPluginGrant } from "@orb/testkit/node/composed";
import { z } from "zod";

const NANOGPT: ProviderId = providerIdSchema.parse(NANOGPT_PROVIDER_ID);
const KIMI = "moonshotai/kimi-k3";
const THOUGHT = "The keeper asked after the ledger; it was kept at dawn.";
const ANSWER = "The ledger is kept.";
const SECOND_ANSWER = "It was kept at dawn.";

// The live list rows for Kimi K3 on each router, trimmed to the fields their readers keep.
const KIMI_ON_NANOGPT = {
  id: KIMI,
  object: "model",
  name: "Kimi K3",
  ["context_length"]: 1_048_576,
  ["max_output_tokens"]: null,
  capabilities: { vision: false, reasoning: true, ["tool_calling"]: true, ["parallel_tool_calls"]: false, ["structured_output"]: true },
  ["reasoning_efforts"]: ["low", "high", "max"],
};
const KIMI_ON_OPENROUTER = {
  id: KIMI,
  name: "Kimi K3",
  ["context_length"]: 1_048_576,
  architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
  ["supported_parameters"]: ["include_reasoning", "max_tokens", "reasoning", "reasoning_effort", "tool_choice", "tools"],
  ["top_provider"]: { ["context_length"]: 1_048_576, ["max_completion_tokens"]: 943_718, ["is_moderated"]: false },
  reasoning: { mandatory: false, ["default_enabled"]: true, ["supported_efforts"]: ["max", "high", "low", "none"], ["default_effort"]: "max" },
};

/** A router's chat-completions stream: `delta` frames, then the terminal frame with its reason and usage. */
function routerSse(deltas: readonly Readonly<Record<string, unknown>>[], finish = "stop"): Response {
  const frame = (choice: Readonly<Record<string, unknown>>, usage?: Readonly<Record<string, number>>): string =>
    `data: ${JSON.stringify({ id: "gen-router", object: "chat.completion.chunk", created: 1, model: "m", choices: [choice], ...(usage === undefined ? {} : { usage }) })}\n\n`;
  const body = [
    ...deltas.map((delta) => frame({ index: 0, delta, ["finish_reason"]: null })),
    frame({ index: 0, delta: {}, ["finish_reason"]: finish }, { ["prompt_tokens"]: 10, ["completion_tokens"]: 5, ["total_tokens"]: 15 }),
    "data: [DONE]\n\n",
  ].join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/** A Gemini stream reply: the answer, behind a thought summary when `thought` is given. The thought carries no signature. */
function geminiSse(text: string, thought?: string): Response {
  const frame = {
    candidates: [
      {
        content: { role: "model", parts: [...(thought === undefined ? [] : [{ text: thought, thought: true }]), { text }] },
        finishReason: "STOP",
        index: 0,
      },
    ],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
  };
  return new Response(`data: ${JSON.stringify(frame)}\n\n`, { headers: { "content-type": "text/event-stream" } });
}

const routerRow = z.looseObject({ role: z.string(), content: z.unknown().optional() });
const routerBody = z.looseObject({ messages: z.array(routerRow) });
const geminiBody = z.looseObject({
  contents: z.array(z.looseObject({ role: z.string(), parts: z.array(z.looseObject({ text: z.string().optional(), thought: z.boolean().optional() })) })),
});

/** What turn two sent back of turn one: the prose of its reply, and each place the thought rode. */
interface TurnOneOnWire {
  readonly prose: readonly string[];
  readonly thoughtIn: readonly string[];
}

// Turn one's assistant row on a router: its prose, and every field of the row that holds the thought.
function onRouter(body: unknown): TurnOneOnWire {
  const row = routerBody.parse(body).messages.find((candidate) => candidate.role === "assistant");
  if (row === undefined) {
    throw new Error("turn two sent no assistant row for turn one");
  }
  return {
    prose: typeof row.content === "string" ? [row.content] : [],
    thoughtIn: Object.entries(row).flatMap(([key, value]) => (JSON.stringify(value).includes(THOUGHT) ? [key] : [])),
  };
}

// Turn one's model row on Gemini: its prose parts, and each part that holds the thought.
function onGemini(body: unknown): TurnOneOnWire {
  const parts = geminiBody.parse(body).contents.flatMap((row) => (row.role === "model" ? row.parts : []));
  return {
    prose: parts.flatMap((part) => (part.thought !== true && part.text !== undefined ? [part.text] : [])),
    thoughtIn: parts.flatMap((part) => (part.text?.includes(THOUGHT) === true ? [part.thought === true ? "thought" : "text"] : [])),
  };
}

interface SecondRoute {
  readonly provider: ProviderId;
  readonly model: string;
  readonly reply: () => Response;
  readonly read: (body: unknown) => TurnOneOnWire;
}

const SECOND_ROUTES = {
  nanogpt: { provider: NANOGPT, model: KIMI, reply: () => routerSse([{ role: "assistant", content: SECOND_ANSWER }]), read: onRouter },
  openrouter: {
    provider: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
    model: KIMI,
    reply: () => routerSse([{ role: "assistant", content: SECOND_ANSWER }]),
    read: onRouter,
  },
  google: { provider: providerIdSchema.parse("google"), model: "gemini-3.8-flash", reply: () => geminiSse(SECOND_ANSWER), read: onGemini },
} as const satisfies Readonly<Record<string, SecondRoute>>;

function list(url: URL): unknown {
  if (url.hostname.includes("openrouter")) {
    return url.pathname.endsWith("/endpoints")
      ? { data: { id: KIMI, endpoints: [] } }
      : { data: url.searchParams.has("output_modalities") ? [] : [KIMI_ON_OPENROUTER] };
  }
  if (url.hostname.includes("nano-gpt")) {
    return { object: "list", data: url.pathname.endsWith("/models") ? [KIMI_ON_NANOGPT] : [] };
  }
  return { models: [], data: [] };
}

/** The route turn one runs on, and how it thinks there. */
interface FirstRoute {
  readonly provider: ProviderId;
  /** Absent, Kimi K3. */
  readonly model?: string;
  readonly reply: () => Response;
  /** The replies after `reply` that end turn one's tool loop: `reply` calls the plugin tool and these answer. */
  readonly toolLoopReplies?: readonly (() => Response)[];
}

const ON_NANOGPT: FirstRoute = { provider: NANOGPT, reply: () => routerSse([{ role: "assistant", ["reasoning_content"]: THOUGHT }, { content: ANSWER }]) };

const PLUGIN = "ledger-lookup";
const TOOL = pluginToolWireName(PLUGIN, "lookup");
const CALL_ID = "call-ledger-1";

/** Turn one's first step thinks in `reasoning_content` and calls the tool; the loop's next step answers. */
const TOOL_LOOP_ON_NANOGPT: FirstRoute = {
  provider: NANOGPT,
  reply: () =>
    routerSse(
      [
        { role: "assistant", ["reasoning_content"]: THOUGHT },
        { ["tool_calls"]: [{ index: 0, id: CALL_ID, type: "function", function: { name: TOOL, arguments: "{}" } }] },
      ],
      "tool_calls",
    ),
  toolLoopReplies: [() => routerSse([{ role: "assistant", content: ANSWER }])],
};

/** Turn two's request body, after turn one thought on `first` (NanoGPT, in `reasoning_content`) and the chat moved to
 *  `second`. */
async function turnTwoBody(second: SecondRoute, first: FirstRoute = ON_NANOGPT): Promise<unknown> {
  const bodies: unknown[] = [];
  const turnOne = [first.reply, ...(first.toolLoopReplies ?? [])];
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({ params: { effort: "high", carryReasoning: "conversation" } }),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, pluginSpawn: spawn, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json(list(new URL(request.url)));
      }
      bodies.push(await request.json());
      const scripted = turnOne[bodies.length - 1];
      return scripted === undefined ? second.reply() : scripted();
    },
  });
  if (first.toolLoopReplies !== undefined) {
    await installLookupTool(h);
  }
  const bind = async (provider: ProviderId, model: string): Promise<void> => {
    const credential = await h.root.services.credentials.add({ principal: h.owner, provider, key: "controlled-vendor-key" });
    const connection = await h.root.services.connection.create({ principal: h.owner, providerId: provider, credentialId: credential.id, baseUrl: null, model });
    await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  };
  await bind(first.provider, first.model ?? KIMI);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Is the ledger kept?" })).aborted).toBe(false);
  if (second.provider !== first.provider) {
    await bind(second.provider, second.model);
  }
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "When?" })).aborted).toBe(false);
  const body = bodies[turnOne.length];
  if (bodies.length !== turnOne.length + 1 || body === undefined) {
    throw new Error(`expected ${String(turnOne.length + 1)} chat requests, got ${String(bodies.length)}`);
  }
  return body;
}

/** Install and enable the plugin whose `lookup` tool turn one's reply calls. */
async function installLookupTool(h: Awaited<ReturnType<typeof createChatRoot>>): Promise<void> {
  const manifest = pluginManifestSchema.parse({
    id: PLUGIN,
    name: "Ledger lookup",
    description: "Look up the ledger.",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    capabilities: ["tools.register"],
  });
  const source =
    'orb.host(1).tools.register({name:"lookup",description:"Look up the ledger.",parameters:{type:"object",properties:{},additionalProperties:false},handler:()=>"kept"});';
  const installed = await seedInstalledPlugin(h.root, { caller: h.owner, bundle: makePluginBundle(manifest, source, h.root.clock.now()), grant: [] });
  const enabled = await seedPluginGrant(h.root, {
    caller: h.owner,
    pluginId: installed.outcome.id,
    grant: manifest.capabilities,
    acknowledgedNetHosts: [],
    enable: true,
  });
  expect(enabled.outcome.status).toBe("enabled");
}

// NanoGPT and OpenRouter both state replay text for Kimi K3; Gemini replays only signed thinking.
const CASES = [
  { second: "nanogpt", thoughtIn: ["reasoning_content"] },
  { second: "openrouter", thoughtIn: ["reasoning"] },
  { second: "google", thoughtIn: [] },
] as const satisfies readonly { second: keyof typeof SECOND_ROUTES; thoughtIn: readonly string[] }[];

test.for(CASES)("turn one's NanoGPT thinking rides turn two on $second as $thoughtIn", { tags: ["slow"] }, async ({ second, thoughtIn }) => {
  const route = SECOND_ROUTES[second];
  const sent = route.read(await turnTwoBody(route));
  expect(sent.prose).toEqual([ANSWER]);
  expect(sent.thoughtIn).toEqual(thoughtIn);
});

// OpenRouter streams Kimi's thinking both as text and as its `reasoning_details`; the details are the signed provenance and
// ride back whole beside the text, never replaced by a plain copy of it.
const DETAIL = { type: "reasoning.text", text: THOUGHT, format: "unknown", index: 0 };
const detailsRow = z.looseObject({ role: z.string(), ["reasoning_details"]: z.unknown().optional() });

test("turn one's OpenRouter details ride turn two on OpenRouter whole", { tags: ["slow"] }, async () => {
  const route = SECOND_ROUTES.openrouter;
  const body = await turnTwoBody(route, {
    provider: route.provider,
    reply: () => routerSse([{ role: "assistant", reasoning: THOUGHT, ["reasoning_details"]: [DETAIL] }, { content: ANSWER }]),
  });
  expect(route.read(body)).toEqual({ prose: [ANSWER], thoughtIn: ["reasoning", "reasoning_details"] });
  const row = z
    .looseObject({ messages: z.array(detailsRow) })
    .parse(body)
    .messages.find((candidate) => candidate.role === "assistant");
  expect(row?.["reasoning_details"]).toEqual([DETAIL]);
});

// A tool step's thinking is stored on the tool exchange, and a later turn replays that exchange through its own read gate.
// NanoGPT takes the stored plain thinking back on the tool-call row; Gemini replays only signed thinking, so it gets none.
const TOOL_STEP_CASES = [
  { second: "nanogpt", thoughtIn: ["reasoning_content"] },
  { second: "google", thoughtIn: [] },
] as const satisfies readonly { second: keyof typeof SECOND_ROUTES; thoughtIn: readonly string[] }[];

function toolStepThoughtOn(second: keyof typeof SECOND_ROUTES, body: unknown): readonly string[] {
  if (second === "google") {
    return onGemini(body).thoughtIn;
  }
  return routerBody
    .parse(body)
    .messages.flatMap((row) =>
      row.role === "assistant" ? Object.entries(row).flatMap(([key, value]) => (JSON.stringify(value).includes(THOUGHT) ? [key] : [])) : [],
    );
}

test.for(TOOL_STEP_CASES)(
  "turn one's NanoGPT tool-step thinking rides turn two on $second as $thoughtIn",
  { tags: ["slow"] },
  async ({ second, thoughtIn }) => {
    const body = await turnTwoBody(SECOND_ROUTES[second], TOOL_LOOP_ON_NANOGPT);
    expect(toolStepThoughtOn(second, body)).toEqual(thoughtIn);
  },
);

// Only a route whose model takes plain text back stores its streamed thinking as a plain part. Gemini's thought summary
// carries no signature, so it is stored as nothing: a chat that moves from it to a route that takes plain text back
// sends that route no thinking it never stored as plain.
const ON_GEMINI: FirstRoute = { provider: SECOND_ROUTES.google.provider, model: SECOND_ROUTES.google.model, reply: () => geminiSse(ANSWER, THOUGHT) };

test("turn one's unsigned Gemini thinking does not ride turn two on NanoGPT", { tags: ["slow"] }, async () => {
  const route = SECOND_ROUTES.nanogpt;
  const sent = route.read(await turnTwoBody(route, ON_GEMINI));
  expect(sent.prose).toEqual([ANSWER]);
  expect(sent.thoughtIn).toEqual([]);
});

// A reply that streamed no thinking leaves no thinking part, so turn two's row for it holds no thinking field, not an empty one.
const THINKING_FIELDS = ["reasoning_content", "reasoning", "reasoning_details"];

test("a turn that streamed no thinking sends turn two no thinking field", { tags: ["slow"] }, async () => {
  const route = SECOND_ROUTES.nanogpt;
  const body = await turnTwoBody(route, { provider: NANOGPT, reply: () => routerSse([{ role: "assistant", content: ANSWER }]) });
  const row = routerBody.parse(body).messages.find((candidate) => candidate.role === "assistant");
  expect(row?.content).toBe(ANSWER);
  expect(nonEmpty(Object.keys(row ?? {})).filter((key) => THINKING_FIELDS.includes(key))).toEqual([]);
});
