// @subject packages/inference/src/backends/wire/logprobs.ts
// @subject packages/inference/src/plan/request.ts
// A preset that asks for token logprobs gets them where the route returns them: the funnel grants a depth within the
// route's own, each wire spells the ask in its vendor's words, and the scored tokens the stream carried come back on
// the turn. A route that returns none, or returns them only with reasoning off on a turn that reasons, sends no ask
// and names the dropped setting. Each case runs the production executor with only the provider's bytes scripted.
import type { TokenLogprob } from "@orb/contracts/chat";
import type { Capability, ChatApi, ProviderId } from "@orb/contracts/inference";
import { NANOGPT_PROVIDER_ID, OPENAI_PROVIDER_ID, providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ChatResult } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { JsonValue } from "@orb/kit/json";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Write two words." }] };
const EVENT_STREAM = { "content-type": "text/event-stream" };
const DEEPSEEK: ProviderId = providerIdSchema.parse("deepseek");
const NANOGPT: ProviderId = providerIdSchema.parse(NANOGPT_PROVIDER_ID);
const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
const GOOGLE: ProviderId = providerIdSchema.parse("google");
const DEPTH = 2;

/** What the vendor scored, in the reply order: the tokens each case's stream carries and the turn must hand back. */
const SCORED: readonly TokenLogprob[] = [
  {
    token: "Sun",
    logprob: -1.4,
    top: [
      { token: "Sure", logprob: -0.52 },
      { token: "Sun", logprob: -1.4 },
    ],
  },
  {
    token: "shine",
    logprob: -0.53,
    top: [
      { token: "shine", logprob: -0.53 },
      { token: "set", logprob: -1.1 },
    ],
  },
];

/** OpenAI's token shape, as chat completions and Responses both stream it. */
function openAiToken({ token, logprob, top }: TokenLogprob): JsonValue {
  return { token, logprob, bytes: [], ["top_logprobs"]: top.map((alternative) => ({ ...alternative, bytes: [] })) };
}

function chatCompletionsSse(chunks: readonly { readonly content: string; readonly logprobs?: JsonValue }[]): string {
  const frame = (choice: Record<string, JsonValue>, totals?: JsonValue): string =>
    `data: ${JSON.stringify({ id: "gen-scripted", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, ...choice }], ...(totals === undefined ? {} : { usage: totals }) })}\n\n`;
  const body = chunks.map(({ content, logprobs }) => frame({ delta: { content }, ["finish_reason"]: null, ...(logprobs === undefined ? {} : { logprobs }) }));
  const usage = { ["prompt_tokens"]: 10, ["completion_tokens"]: 2, ["total_tokens"]: 12 };
  return `${body.join("")}${frame({ delta: {}, ["finish_reason"]: "stop" }, usage)}data: [DONE]\n\n`;
}

/** A chat-completions stream that scores each word; DeepSeek's `reasoning_content` list scores its thinking and must not
 *  reach the reply's tokens. */
const SCORED_CHAT = chatCompletionsSse(
  SCORED.map((scored) => ({
    content: scored.token,
    logprobs: { content: [openAiToken(scored)], ["reasoning_content"]: [openAiToken({ token: "Hmm", logprob: -0.1, top: [] })] },
  })),
);
const UNSCORED_CHAT = chatCompletionsSse([{ content: "Sunshine" }]);

function responsesSse(): string {
  const response = { id: "resp-scripted", ["created_at"]: 1, model: "m" };
  const item = "msg_scripted";
  const frames = [
    { type: "response.created", response },
    { type: "response.output_item.added", ["output_index"]: 0, item: { id: item, type: "message", role: "assistant", status: "in_progress", content: [] } },
    ...SCORED.map((scored) => ({
      type: "response.output_text.delta",
      ["item_id"]: item,
      ["output_index"]: 0,
      ["content_index"]: 0,
      delta: scored.token,
      logprobs: [openAiToken(scored)],
    })),
    // The vendor repeats the whole list on the done frame; reading it too would score every token twice.
    { type: "response.output_text.done", ["item_id"]: item, ["output_index"]: 0, ["content_index"]: 0, text: "Sunshine", logprobs: SCORED.map(openAiToken) },
    {
      type: "response.output_item.done",
      ["output_index"]: 0,
      item: { id: item, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Sunshine", annotations: [] }] },
    },
    { type: "response.completed", response: { ...response, usage: { ["input_tokens"]: 10, ["output_tokens"]: 2 } } },
  ];
  return frames.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join("");
}

/** Gemini's shape: one chunk scoring both steps, the chosen token per step beside that step's top candidates. */
function googleSse(): string {
  const frame = {
    candidates: [
      {
        content: { role: "model", parts: [{ text: "Sunshine" }] },
        index: 0,
        finishReason: "STOP",
        logprobsResult: {
          chosenCandidates: SCORED.map((scored, step) => ({ token: scored.token, tokenId: step, logProbability: scored.logprob })),
          topCandidates: SCORED.map((scored) => ({
            candidates: scored.top.map((alternative, rank) => ({ token: alternative.token, tokenId: rank, logProbability: alternative.logprob })),
          })),
        },
      },
    ],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
  };
  return `data: ${JSON.stringify(frame)}\n\n`;
}

interface Route {
  readonly providerId: ProviderId;
  readonly model: string;
  readonly api: Extract<ChatApi, "chat-completions" | "responses" | "google-generative-ai">;
  readonly capability?: Capability;
}

interface SentTurn {
  readonly body: Record<string, unknown>;
  readonly turn: ChatResult;
}

/** One turn on `route` under `params`, its single reply `sse`: the body the wire sent and the turn it read back. */
async function sentTurn(route: Route, params: UserIntent, sse: string): Promise<SentTurn> {
  using replies = finiteReplies("logprob stream", [sse]);
  const bodies: Record<string, unknown>[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ models: [], data: [] });
      }
      const body: unknown = await request.json();
      if (!isPlainObject(body)) {
        throw new Error("the wire sent a body that is not a JSON object");
      }
      bodies.push(body);
      return new Response(replies.take(), { status: 200, headers: EVENT_STREAM });
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: route.providerId,
    model: route.model,
    api: route.api,
    ...(route.api === "responses" ? { declaredFeatures: {} } : {}),
    ...(route.capability === undefined ? {} : { capability: route.capability }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
  const [body] = bodies;
  if (body === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { body, turn };
}

function logprobDrops(turn: ChatResult): readonly unknown[] {
  return turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped && event.knob === "logprobs");
}

const DEEPSEEK_CHAT: Route = { providerId: DEEPSEEK, model: "deepseek-flash", api: "chat-completions" };

test("a DeepSeek chat turn asks for the preset's depth and stores the reply's scored tokens, never the thinking's", async () => {
  const { body, turn } = await sentTurn(DEEPSEEK_CHAT, { logprobs: DEPTH }, SCORED_CHAT);
  expect(body).toMatchObject({ logprobs: true, ["top_logprobs"]: DEPTH });
  expect(turn.logprobs).toEqual(SCORED);
  expect(logprobDrops(turn)).toEqual([]);
});

test("a turn that asks for no logprobs sends no ask and reads none, even where the stream scores its tokens", async () => {
  const { body, turn } = await sentTurn(DEEPSEEK_CHAT, {}, SCORED_CHAT);
  expect(body).not.toHaveProperty("logprobs");
  expect(body).not.toHaveProperty("top_logprobs");
  expect(turn.logprobs).toBeUndefined();
});

test("a DeepSeek Responses turn joins the logprob include and reads each delta's tokens once", async () => {
  const { body, turn } = await sentTurn({ ...DEEPSEEK_CHAT, api: "responses" }, { logprobs: DEPTH }, responsesSse());
  expect(body["top_logprobs"]).toBe(DEPTH);
  expect(body["include"]).toContain("message.output_text.logprobs");
  expect(turn.reply).toBe("Sunshine");
  expect(turn.logprobs).toEqual(SCORED);
});

test("a Gemini route that states logprobs sends responseLogprobs with the depth and reads the chosen and top candidates", async () => {
  // Every Gemini model the shipped rows know refuses logprobs, so the connection states them, as a user's own would.
  const route: Route = {
    providerId: GOOGLE,
    model: "gemini-3.8-flash",
    api: "google-generative-ai",
    capability: generationCapability({ logprobs: { maxDepth: 20 } }),
  };
  const { body, turn } = await sentTurn(route, { logprobs: DEPTH }, googleSse());
  expect(body["generationConfig"]).toMatchObject({ responseLogprobs: true, logprobs: DEPTH });
  expect(turn.reply).toBe("Sunshine");
  expect(turn.logprobs).toEqual(SCORED);
});

// The funnel's own refusal, driven at the executor. In the product a one-route NanoGPT connection never reaches it: the
// preset value is removed before the turn (D68), and the editor omits the row, so no NanoGPT user sees this drop.
test("a route that states no logprobs gets no ask, and the funnel names the dropped setting", async () => {
  const { body, turn } = await sentTurn(
    { providerId: NANOGPT, model: "deepseek/deepseek-v4.1-flash", api: "chat-completions" },
    { logprobs: DEPTH },
    UNSCORED_CHAT,
  );
  expect(body).not.toHaveProperty("logprobs");
  expect(body).not.toHaveProperty("top_logprobs");
  expect(logprobDrops(turn)).toHaveLength(1);
  expect(turn.logprobs).toBeUndefined();

  // Positive control: the same ask on a route that returns them is sent and not dropped.
  const control = await sentTurn(DEEPSEEK_CHAT, { logprobs: DEPTH }, SCORED_CHAT);
  expect(control.body).toMatchObject({ logprobs: true });
  expect(logprobDrops(control.turn)).toEqual([]);
});

const OPENAI_REASONING: Route = { providerId: OPENAI, model: "gpt-6-luna", api: "chat-completions" };

test("an OpenAI model that scores tokens only with reasoning off refuses the ask on a reasoning turn and takes it at effort none", async () => {
  const reasoning = await sentTurn(OPENAI_REASONING, { logprobs: DEPTH, effort: "low" }, UNSCORED_CHAT);
  expect(reasoning.body).not.toHaveProperty("logprobs");
  expect(logprobDrops(reasoning.turn)).toHaveLength(1);

  const off = await sentTurn(OPENAI_REASONING, { logprobs: DEPTH, effort: "none" }, SCORED_CHAT);
  expect(off.body).toMatchObject({ logprobs: true, ["top_logprobs"]: DEPTH });
  expect(logprobDrops(off.turn)).toEqual([]);
});

test("a depth past the route's own is sent at the route's ceiling", async () => {
  // Chat completions takes at most 5 alternatives on this model; the vendor answers 400 past it.
  const { body } = await sentTurn(OPENAI_REASONING, { logprobs: 20, effort: "none" }, SCORED_CHAT);
  expect(body["top_logprobs"]).toBe(5);
});
