// A chat on a route whose model takes its plain thinking back carries turn one's thinking into turn two, and a chat moved
// to a route that replays only signed thinking sends that stored plain thinking nowhere.
// @subject packages/server/src/domain/chat/engine/pipeline.ts
// @subject packages/server/src/domain/chat/substrate/wire-history.ts
// @subject packages/inference/src/contract/chat.ts
import type { ProviderId } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createChatRoot, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { z } from "zod";

const NANOGPT: ProviderId = providerIdSchema.parse("nanogpt");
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
function routerSse(deltas: readonly Readonly<Record<string, unknown>>[]): Response {
  const frame = (choice: Readonly<Record<string, unknown>>, usage?: Readonly<Record<string, number>>): string =>
    `data: ${JSON.stringify({ id: "gen-router", object: "chat.completion.chunk", created: 1, model: "m", choices: [choice], ...(usage === undefined ? {} : { usage }) })}\n\n`;
  const body = [
    ...deltas.map((delta) => frame({ index: 0, delta, ["finish_reason"]: null })),
    frame({ index: 0, delta: {}, ["finish_reason"]: "stop" }, { ["prompt_tokens"]: 10, ["completion_tokens"]: 5, ["total_tokens"]: 15 }),
    "data: [DONE]\n\n",
  ].join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

function geminiSse(text: string): Response {
  const frame = {
    candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 }],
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
  google: { provider: providerIdSchema.parse("google"), model: "gemini-3-flash", reply: () => geminiSse(SECOND_ANSWER), read: onGemini },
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
  readonly reply: () => Response;
}

const ON_NANOGPT: FirstRoute = { provider: NANOGPT, reply: () => routerSse([{ role: "assistant", ["reasoning_content"]: THOUGHT }, { content: ANSWER }]) };

/** Turn two's request body, after turn one thought on `first` (NanoGPT, in `reasoning_content`) and the chat moved to
 *  `second`. */
async function turnTwoBody(second: SecondRoute, first: FirstRoute = ON_NANOGPT): Promise<unknown> {
  const bodies: unknown[] = [];
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({ params: { effort: "high", carryReasoning: "conversation" } }),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json(list(new URL(request.url)));
      }
      bodies.push(await request.json());
      return bodies.length === 1 ? first.reply() : second.reply();
    },
  });
  const bind = async (provider: ProviderId, model: string): Promise<void> => {
    const credential = await h.root.services.credentials.add({ principal: h.owner, provider, key: "controlled-vendor-key" });
    const connection = await h.root.services.connection.create({ principal: h.owner, providerId: provider, credentialId: credential.id, baseUrl: null, model });
    await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  };
  await bind(first.provider, KIMI);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Is the ledger kept?" })).aborted).toBe(false);
  if (second.provider !== first.provider) {
    await bind(second.provider, second.model);
  }
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "When?" })).aborted).toBe(false);
  const [, body] = bodies;
  if (bodies.length !== 2 || body === undefined) {
    throw new Error(`expected two chat requests, got ${String(bodies.length)}`);
  }
  return body;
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
