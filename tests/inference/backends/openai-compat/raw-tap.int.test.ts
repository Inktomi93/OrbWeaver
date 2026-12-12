// @subject packages/inference/src/backends/openai-compat/raw-tap.ts
// @subject packages/inference/src/backends/openai-compat/responses-dialect.ts
// What the SDKs strip from a stream is never lost in silence. A refusal is MAPPED onto a refusal event: OpenAI streams
// it on `delta.refusal` (chat-completions), `response.refusal.*` and the refusal parts of a finished message item
// (`/responses`), none of which either SDK reads. A delta key or an output item type no table names is WITNESSED: the
// turn completes and carries a warning naming the key and the route. It is REFUSED only when the turn ended with no
// content after something unread arrived. Each case streams the real frame through the production executor, with only
// the provider's bytes scripted.
import type { ChatDeltaKey, ConnectionTransportDoc, ProviderId } from "@orb/contracts/inference";
import {
  CHAT_DELTA_KEY,
  CHAT_DELTA_KEYS,
  CUSTOM_OPENAI_PROVIDER_ID,
  LITEROUTER_PROVIDER_ID,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  providerIdSchema,
  WARNING_CODE,
} from "@orb/contracts/inference";
import type { ChatEvent, ChatHistoryMessage, ChatResult } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import type { JsonObject } from "@orb/kit/json";
import { finiteReplies, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { PROVIDER_UNMODELLED_EVENT } from "#inference/backends/http/provider-log.ts";
import type { ChatDeltaHandling } from "#inference/backends/openai-compat/raw-tap.ts";
import { COMPATIBLE_DELTA_HANDLING, OPENAI_DELTA_HANDLING, ROUTER_DELTA_HANDLING } from "#inference/backends/openai-compat/raw-tap.ts";
import { MAX_WITNESSES_PER_TURN } from "#inference/backends/wire/unmodelled-witness.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

// One openai-compat chat turn against a scripted SSE body. The reply plan owns the single scripted body (a second request,
// or none at all, fails disposal), the production root runs the turn, and a provider rejection is RETURNED rather than
// thrown, so a case reads the typed failure and a resolved case reads the turn.

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };
const EVENT_STREAM = { "content-type": "text/event-stream" };
const MODEL = "scripted-model";

/** The three chat dialects the refusal cases drive: the built-in OpenAI row (`@ai-sdk/openai`'s own chat model), the
 *  plain compatible row (`@ai-sdk/openai-compatible`) and OpenRouter (its own SDK). */
const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
const COMPATIBLE: ProviderId = providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID);
const OPENROUTER: ProviderId = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const DEEPSEEK: ProviderId = providerIdSchema.parse("deepseek");
const LITEROUTER: ProviderId = providerIdSchema.parse(LITEROUTER_PROVIDER_ID);

interface ScriptedTurn {
  readonly turn: ChatResult | undefined;
  readonly rejection: ProviderError | undefined;
  /** The root's log ring when this turn ended, one JSON line per entry; `provider.*` events ride it at debug level. */
  readonly logs: readonly string[];
}

/** The refusal a case expects. A resolved turn means the case's premise fell over, and reading `.kind` off it would
 *  assert on a field that does not exist. */
function rejected(outcome: ScriptedTurn, label: string): ProviderError {
  if (outcome.rejection === undefined) {
    throw new Error(`${label}: expected the turn to be refused, but it resolved`);
  }
  return outcome.rejection;
}

/** The resolved turn of a case that must have completed. */
function resolved(outcome: ScriptedTurn, label: string): ChatResult {
  if (outcome.turn === undefined) {
    throw new Error(`${label}: expected the turn to resolve, but it was refused with ${outcome.rejection?.message ?? "no reason"}`);
  }
  return outcome.turn;
}

/** A chat-completions stream: one chunk per delta, a closing chunk with the finish (`stop` unless named) and the usage,
 *  and the `[DONE]` line. */
function chatCompletionsSse(deltas: readonly Record<string, unknown>[], closing = "stop"): string {
  const chunk = (delta: Record<string, unknown>, finish: string | null, totals?: Record<string, unknown>): string =>
    `data: ${JSON.stringify({
      id: "gen-scripted",
      object: "chat.completion.chunk",
      created: 1,
      model: MODEL,
      choices: [{ index: 0, delta, ["finish_reason"]: finish }],
      ...(totals === undefined ? {} : { usage: totals }),
    })}\n\n`;
  const usage = { ["prompt_tokens"]: 10, ["completion_tokens"]: 5, ["total_tokens"]: 15 };
  return `${deltas.map((delta) => chunk(delta, null)).join("")}${chunk({}, closing, usage)}data: [DONE]\n\n`;
}

/** One `/responses` stream frame: a JSON object that names its own type. */
type ResponsesFrame = JsonObject & { readonly type: string };

/** A `/responses` stream: the envelope's created and completed frames around `middle`. */
function responsesSse(middle: readonly ResponsesFrame[]): string {
  const response = { id: "resp-scripted", ["created_at"]: 1, model: MODEL };
  const frames = [
    { type: "response.created", response },
    ...middle,
    { type: "response.completed", response: { ...response, usage: { ["input_tokens"]: 10, ["output_tokens"]: 5 } } },
  ];
  return frames.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join("");
}

/** `transport` is the connection's own transport doc, so a case can mount a `responseMap` row. */
type ScriptedRoute =
  | { readonly api: "chat-completions"; readonly providerId: ProviderId; readonly transport?: ConnectionTransportDoc }
  | { readonly api: "responses"; readonly providerId?: never; readonly transport?: never };

/** Several chat turns on ONE root, one scripted reply each in order, run through the production executor. */
async function scriptedTurns(route: ScriptedRoute, sses: readonly string[]): Promise<readonly ScriptedTurn[]> {
  using replies = finiteReplies("openai-compat sse", sses);
  let sleepPath: string | undefined;
  await using root = await createRuntimeRoot({
    logLevel: "debug",
    providerFetch: (input, init) => {
      // A row that can sleep (vLLM) is asked whether it is asleep before each turn. The scripted server is awake, in
      // the vendor's own answer shape, and the question spends no scripted reply.
      if (sleepPath !== undefined && new URL(new Request(input, init).url).pathname.endsWith(sleepPath)) {
        return Promise.resolve(Response.json({ ["is_sleeping"]: false }));
      }
      return Promise.resolve(new Response(replies.take(), { status: 200, headers: EVENT_STREAM }));
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: route.api === "responses" ? DEEPSEEK : route.providerId,
    model: MODEL,
    ...(route.api === "responses" ? { api: "responses" as const, declaredFeatures: {} } : {}),
    capability: generationCapability(),
    ...(route.transport === undefined ? {} : { transport: route.transport }),
  });
  sleepPath = connection.features.sleep?.isSleepingPath;
  const outcomes: ScriptedTurn[] = [];
  for (const _sse of sses) {
    try {
      const turn = await root.app.runtime.executor.runChatTurn({
        signal: new AbortController().signal,
        connection: transcriptConnection(connection),
        params: {},
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        history: [USER_LINE],
      });
      outcomes.push({ turn, rejection: undefined, logs: root.observability.logLines(1000) });
    } catch (error) {
      if (!(error instanceof ProviderError)) {
        throw new Error(`the turn rejected with a non-provider failure: ${String(error)}`, { cause: error });
      }
      outcomes.push({ turn: undefined, rejection: error, logs: root.observability.logLines(1000) });
    }
  }
  return outcomes;
}

/** One chat turn whose single scripted reply is `sse`. */
async function scriptedTurn(route: ScriptedRoute, sse: string): Promise<ScriptedTurn> {
  const [outcome] = await scriptedTurns(route, [sse]);
  if (outcome === undefined) {
    throw new Error("the scripted turn produced no outcome");
  }
  return outcome;
}

type RefusalEvent = Extract<ChatEvent, { readonly kind: "refusal" }>;
type WitnessEvent = Extract<ChatEvent, { readonly kind: "warning"; readonly code: typeof WARNING_CODE.unmodelledWireField }>;

const REFUSAL_WORDS = "I can't help with that.";
const CHAT_DIALECTS = [OPENAI, COMPATIBLE, OPENROUTER];
const FUTURE_KEY = "future_channel";
const FUTURE_ITEM = "future_item";

function refusalsOf(events: readonly ChatEvent[]): readonly RefusalEvent[] {
  return events.filter((event): event is RefusalEvent => event.kind === "refusal");
}

function witnessesOf(events: readonly ChatEvent[]): readonly WitnessEvent[] {
  return events.filter((event): event is WitnessEvent => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField);
}

/** How many `provider.unmodelled` lines the log ring holds. */
function unmodelledLogLines(logs: readonly string[]): number {
  return logs.filter((line) => line.includes(`"event":"${PROVIDER_UNMODELLED_EVENT}"`)).length;
}

test.for(CHAT_DIALECTS)("%s: a chat-completions delta.refusal reaches the turn as a refusal event carrying the vendor's words", async (providerId) => {
  // OpenAI sends `"refusal": null` on every ordinary delta, so the first frame also proves a null key is no refusal.
  const sse = chatCompletionsSse([{ role: "assistant", content: null, refusal: null }, { refusal: "I can't " }, { refusal: "help with that." }]);
  const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId }, sse), "refusal delta");
  expect(turn.reply, "the premise: a refused turn carries no reply").toBe("");
  expect(turn.finishReason).toBe("filter");
  expect(refusalsOf(turn.events)).toMatchObject([{ kind: "refusal", explanation: REFUSAL_WORDS, retried: false, fallbackModel: null }]);
  expect(witnessesOf(turn.events), "a refusal is mapped, never witnessed").toEqual([]);
});

test.for(CHAT_DIALECTS)("%s: a chunk carrying prose and a refusal keeps the prose as the reply and the refusal off it", async (providerId) => {
  // The SDK streams a chunk's content and then its refusal as two text deltas; only the refusal's delta is claimed.
  const sse = chatCompletionsSse([{ content: "Partly: ", refusal: "I can't " }, { refusal: "help with that." }]);
  const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId }, sse), "prose and refusal");
  expect(turn.reply).toBe("Partly: ");
  expect(refusalsOf(turn.events)).toMatchObject([{ kind: "refusal", explanation: REFUSAL_WORDS }]);
});

// A `responseMap` belongs to an endpoint row, which speaks the openai-compatible dialect; the OpenRouter SDK's usage schema
// would refuse the map's rebuilt usage for its own reason.
test("a delta.refusal survives a row's responseMap, which rebuilds every delta before the tap reads it", async () => {
  const transport = { responseMap: { contentPath: "choices.0.delta.text" } };
  const sse = chatCompletionsSse([{ refusal: "I can't " }, { refusal: "help with that." }]);
  const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId: COMPATIBLE, transport }, sse), "mapped refusal delta");
  expect(turn.reply, "the premise: a refused turn carries no reply").toBe("");
  expect(turn.finishReason).toBe("filter");
  expect(refusalsOf(turn.events)).toMatchObject([{ kind: "refusal", explanation: REFUSAL_WORDS }]);

  // Positive control: the same row's own content path still carries an ordinary reply, and a null refusal is no refusal.
  const ordinary = chatCompletionsSse([{ text: "Hello there.", refusal: null }]);
  const answered = resolved(await scriptedTurn({ api: "chat-completions", providerId: COMPATIBLE, transport }, ordinary), "mapped ordinary reply");
  expect(answered.reply).toBe("Hello there.");
  expect(refusalsOf(answered.events)).toEqual([]);
});

test.for(CHAT_DIALECTS)("%s: a turn whose deltas carry only a null refusal is an ordinary reply", async (providerId) => {
  const sse = chatCompletionsSse([{ role: "assistant", content: "Hello there.", refusal: null }]);
  const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId }, sse), "null refusal");
  expect(turn.reply).toBe("Hello there.");
  expect(turn.finishReason).toBe("stop");
  expect(refusalsOf(turn.events)).toEqual([]);
  expect(witnessesOf(turn.events)).toEqual([]);
});

test.for(CHAT_DIALECTS)("%s: a delta key no table names is witnessed by key and route and the turn completes", async (providerId) => {
  const sse = chatCompletionsSse([{ role: "assistant", content: "Hello ", [FUTURE_KEY]: "ignored" }, { content: "there." }]);
  const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId }, sse), "unknown delta key");
  expect(turn.reply, "the answer the SDK did read survives the unread key").toBe("Hello there.");
  expect(turn.finishReason).toBe("stop");
  expect(witnessesOf(turn.events)).toMatchObject([{ key: FUTURE_KEY, route: { provider: providerId, api: "chat-completions" } }]);

  // Positive control: the same tape without the key carries no witness, so the warning above is that key.
  const clean = resolved(
    await scriptedTurn({ api: "chat-completions", providerId }, chatCompletionsSse([{ role: "assistant", content: "Hello there." }])),
    "clean",
  );
  expect(witnessesOf(clean.events)).toEqual([]);
});

test.for(CHAT_DIALECTS)("%s: a witnessed delta key is logged once per route and key, though every turn carries the warning", async (providerId) => {
  const sse = chatCompletionsSse([{ role: "assistant", content: "Hi.", [FUTURE_KEY]: "ignored" }]);
  const outcomes = await scriptedTurns({ api: "chat-completions", providerId }, [sse, sse]);
  const turns = outcomes.map((outcome, index) => resolved(outcome, `turn ${index}`));
  expect(turns.map((turn) => witnessesOf(turn.events).length)).toEqual([1, 1]);
  expect(unmodelledLogLines(outcomes.at(-1)?.logs ?? []), "two turns, one route, one key: one log line").toBe(1);
});

test.for(CHAT_DIALECTS)("%s: a vendor that names many distinct delta keys is witnessed up to the per-turn limit and the turn completes", async (providerId) => {
  const keys = Object.fromEntries(Array.from({ length: MAX_WITNESSES_PER_TURN * 2 }, (_unused, index) => [`${FUTURE_KEY}_${String(index)}`, "ignored"]));
  const sse = chatCompletionsSse([{ role: "assistant", content: "Hi.", ...keys }]);
  const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId }, sse), "many unread keys");
  expect(turn.reply).toBe("Hi.");
  const witnessed = witnessesOf(turn.events);
  expect(witnessed, "the list stops at the limit").toHaveLength(MAX_WITNESSES_PER_TURN);
  const [first, ...rest] = nonEmpty(witnessed);
  expect(rest.at(-1)?.message, "the last warning says that more arrived than were named").toContain("more unmodelled things arrived");
  expect(first.message, "an earlier warning says nothing of the sort").not.toContain("more unmodelled things arrived");
});

test.for(CHAT_DIALECTS)("%s: a turn that ends with no content after an unread delta key is refused naming the key and the route", async (providerId) => {
  // The backstop: the unread key may have been the answer.
  const sse = chatCompletionsSse([{ role: "assistant", [FUTURE_KEY]: "the whole answer" }]);
  const refused = rejected(await scriptedTurn({ api: "chat-completions", providerId }, sse), "unread answer");
  expect(refused.kind).toBe("invalid");
  expect(refused.retryable).toBe(false);
  expect(refused.message).toContain(`the delta key "${FUTURE_KEY}"`);
  expect(refused.message).toContain(`${providerId} chat-completions route`);
});

// LiteRouter's kimi-k3.1-pro upstream, recorded live: a reply the cap ends while it thinks streams every delta as
// `{ index: 0, content: "", reasoning_content }`, then a closing `length` chunk with no content at all.
const LITEROUTER_THOUGHT = [
  { role: "assistant", content: "" },
  { index: 0, content: "", ["reasoning_content"]: "We need answer in at most five" },
  { index: 0, content: "", ["reasoning_content"]: " words. Need repeat words e" },
];

test("a LiteRouter reply the output cap ends inside its thinking reports the cap, and the delta's index is no unread key", async () => {
  const turn = resolved(
    await scriptedTurn({ api: "chat-completions", providerId: LITEROUTER }, chatCompletionsSse(LITEROUTER_THOUGHT, "length")),
    "capped thought",
  );
  expect(turn.finishReason).toBe("length");
  expect(turn.reply).toBe("");
  expect(turn.reasoning).toBe("We need answer in at most five words. Need repeat words e");
  expect(witnessesOf(turn.events)).toEqual([]);
});

// A witnessed thing never replaces the finish the vendor classified: the cap (or a filter) already says why the turn has
// nothing to give, so the unread key is warned and the turn reports the finish.
test.for([
  { closing: "length", finishReason: "length" },
  { closing: "content_filter", finishReason: "filter" },
] as const)(
  "a LiteRouter turn that ends $closing with no content after an unread key reports $finishReason, with the key warned",
  async ({ closing, finishReason }) => {
    const sse = chatCompletionsSse([...LITEROUTER_THOUGHT, { index: 0, [FUTURE_KEY]: "the whole answer" }], closing);
    const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId: LITEROUTER }, sse), `${closing} after an unread key`);
    expect(turn.finishReason).toBe(finishReason);
    expect(turn.reply).toBe("");
    expect(witnessesOf(turn.events)).toMatchObject([{ key: FUTURE_KEY, route: { provider: LITEROUTER, api: "chat-completions" } }]);
  },
);

test("a LiteRouter turn that ends stop with no content after an unread key is still refused", async () => {
  // The control: the same stream under a finish that explains nothing keeps the backstop.
  const sse = chatCompletionsSse([...LITEROUTER_THOUGHT, { index: 0, [FUTURE_KEY]: "the whole answer" }], "stop");
  const refused = rejected(await scriptedTurn({ api: "chat-completions", providerId: LITEROUTER }, sse), "unread answer under stop");
  expect(refused.kind).toBe("invalid");
  expect(refused.message).toContain(`the delta key "${FUTURE_KEY}"`);
});

test.for(CHAT_DIALECTS)(
  "%s: a capped reply that is all thought ends on Gemini's signature delta and completes as a reasoning-only turn",
  async (providerId) => {
    // Gemini's compatible layer, live: a reply the cap ends while it thinks streams one delta holding only
    // `extra_content.google.thought_signature`, then `finish_reason: "length"`. The signature belongs to the thought, so
    // nothing the user could be given went unread.
    const signature = { role: "assistant", ["extra_content"]: { google: { ["thought_signature"]: "c2lnbmVk" } } };
    const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId }, chatCompletionsSse([signature], "length")), "all thought");
    expect(turn.finishReason).toBe("length");
    expect(turn.reply).toBe("");
    expect(witnessesOf(turn.events)).toEqual([]);
  },
);

test("a delta key one dialect's SDK reads and the other strips is witnessed only where it is stripped", async () => {
  // The citation as OpenAI sends it, with the span indices its own SDK's chunk schema requires.
  const annotations = [{ type: "url_citation", ["url_citation"]: { ["start_index"]: 0, ["end_index"]: 5, url: "https://example.com/a", title: "A" } }];
  const sse = chatCompletionsSse([{ role: "assistant", content: "Cited.", annotations }]);
  const compat = resolved(await scriptedTurn({ api: "chat-completions", providerId: COMPATIBLE }, sse), "annotations on openai-compatible");
  expect(compat.reply).toBe("Cited.");
  expect(witnessesOf(compat.events)).toMatchObject([{ key: "annotations", route: { provider: COMPATIBLE, api: "chat-completions" } }]);
  // Positive controls: the same bytes on the OpenAI row and on OpenRouter, whose SDKs model the key, carry no witness.
  for (const providerId of [OPENAI, OPENROUTER]) {
    const routed = resolved(await scriptedTurn({ api: "chat-completions", providerId }, sse), `annotations on ${providerId}`);
    expect(routed.reply).toBe("Cited.");
    expect(witnessesOf(routed.events), providerId).toEqual([]);
  }
});

// A vendor's key is outside input: one spelled like an Object prototype member is a key no table names, never a lookup
// that lands on the prototype.
test.for(CHAT_DIALECTS)("%s: a delta key spelled like an Object prototype member is witnessed and the turn completes", async (providerId) => {
  const sse = chatCompletionsSse([{ role: "assistant", content: "Fine.", toString: "vendor data" }]);
  const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId }, sse), "prototype-named delta key");
  expect(turn.reply).toBe("Fine.");
  expect(witnessesOf(turn.events)).toMatchObject([{ key: "toString", route: { provider: providerId, api: "chat-completions" } }]);
});

const MESSAGE_FRAMES = [
  { type: "response.output_item.added", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
  { type: "response.output_text.delta", ["item_id"]: "msg-1", ["output_index"]: 0, delta: "391" },
  { type: "response.output_item.done", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
];

const FUTURE_ITEM_FRAMES = [
  { type: "response.output_item.added", ["output_index"]: 0, item: { type: FUTURE_ITEM, id: "fi-1", payload: "ignored" } },
  { type: "response.output_item.done", ["output_index"]: 0, item: { type: FUTURE_ITEM, id: "fi-1", payload: "ignored" } },
];

test("an output item type outside the /responses item table is witnessed by type and route and the turn completes", async () => {
  const sse = responsesSse([...FUTURE_ITEM_FRAMES, ...MESSAGE_FRAMES.map((frame) => ({ ...frame, ["output_index"]: 1 }))]);
  const turn = resolved(await scriptedTurn({ api: "responses" }, sse), "unknown output item");
  expect(turn.reply, "the answer the SDK did read survives the unread item").toBe("391");
  // Added and done both carry the type; it is witnessed once.
  expect(witnessesOf(turn.events)).toMatchObject([{ key: FUTURE_ITEM, route: { provider: "deepseek", api: "responses" } }]);

  // Positive control: the same tape with only modelled item types carries no witness.
  const folded = resolved(await scriptedTurn({ api: "responses" }, responsesSse(MESSAGE_FRAMES)), "modelled items");
  expect(folded.reply).toBe("391");
  expect(witnessesOf(folded.events)).toEqual([]);
});

test("a /responses turn that ends with no content after an unread item type is refused naming the type and the route", async () => {
  const refused = rejected(await scriptedTurn({ api: "responses" }, responsesSse(FUTURE_ITEM_FRAMES)), "unread answer item");
  expect(refused.kind).toBe("invalid");
  expect(refused.retryable).toBe(false);
  expect(refused.message).toContain(`the output item type "${FUTURE_ITEM}"`);
  expect(refused.message).toContain("deepseek responses route");
});

test("response.refusal frames reach the turn as a refusal event, not a broken stream", async () => {
  const sse = responsesSse([
    { type: "response.output_item.added", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
    { type: "response.refusal.delta", ["item_id"]: "msg-1", ["output_index"]: 0, ["content_index"]: 0, delta: "I can't " },
    { type: "response.refusal.delta", ["item_id"]: "msg-1", ["output_index"]: 0, ["content_index"]: 0, delta: "help with that." },
    { type: "response.refusal.done", ["item_id"]: "msg-1", ["output_index"]: 0, ["content_index"]: 0, refusal: REFUSAL_WORDS },
    { type: "response.output_item.done", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
  ]);
  const turn = resolved(await scriptedTurn({ api: "responses" }, sse), "responses refusal");
  expect(turn.reply, "the premise: a refused turn carries no reply").toBe("");
  expect(turn.finishReason).toBe("filter");
  expect(refusalsOf(turn.events)).toMatchObject([{ kind: "refusal", explanation: REFUSAL_WORDS, retried: false }]);
  expect(witnessesOf(turn.events), "a refusal is mapped, never witnessed").toEqual([]);
});

test("a refusal that arrives only as message content on output_item.done, with no response.refusal frames, is a refusal event", async () => {
  const sse = responsesSse([
    { type: "response.output_item.added", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
    {
      type: "response.output_item.done",
      ["output_index"]: 0,
      item: { type: "message", id: "msg-1", content: [{ type: "refusal", refusal: REFUSAL_WORDS }] },
    },
  ]);
  const turn = resolved(await scriptedTurn({ api: "responses" }, sse), "item-only refusal");
  expect(turn.reply, "the premise: a refused turn carries no reply").toBe("");
  expect(turn.finishReason).toBe("filter");
  expect(refusalsOf(turn.events)).toMatchObject([{ kind: "refusal", explanation: REFUSAL_WORDS }]);

  // Positive control: the same item carrying output text is a reply, so the refusal above is the part type.
  const answered = responsesSse([
    { type: "response.output_item.added", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
    { type: "response.output_text.delta", ["item_id"]: "msg-1", ["output_index"]: 0, delta: "391" },
    {
      type: "response.output_item.done",
      ["output_index"]: 0,
      item: { type: "message", id: "msg-1", content: [{ type: "output_text", text: "391" }] },
    },
  ]);
  const reply = resolved(await scriptedTurn({ api: "responses" }, answered), "item-only answer");
  expect(reply.reply).toBe("391");
  expect(refusalsOf(reply.events)).toEqual([]);
});

test("a refusal carried by both the done frame and the finished item is one refusal, not two", async () => {
  const sse = responsesSse([
    { type: "response.output_item.added", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
    { type: "response.refusal.done", ["item_id"]: "msg-1", ["output_index"]: 0, ["content_index"]: 0, refusal: REFUSAL_WORDS },
    {
      type: "response.output_item.done",
      ["output_index"]: 0,
      item: { type: "message", id: "msg-1", content: [{ type: "refusal", refusal: REFUSAL_WORDS }] },
    },
  ]);
  const turn = resolved(await scriptedTurn({ api: "responses" }, sse), "doubled refusal");
  expect(refusalsOf(turn.events)).toMatchObject([{ explanation: REFUSAL_WORDS }]);
});

// A key a table calls forwarded is one its SDK package reads; if a newer SDK stops reading it, the key's content is lost
// with no witness. Each forwarded key streams through the real SDK model of each dialect, and what it carries reaches the
// turn. The probe table is total over the delta keys, so a key added to the tuple needs a probe or an explicit none.
interface ForwardProbe {
  /** The deltas that carry the key, before the closing chunk. */
  readonly deltas: readonly Record<string, unknown>[];
  /** Whether the turn shows what the key carried. */
  readonly surfaced: (turn: ChatResult) => boolean;
}

const FORWARDED_WORDS = "Forwarded words.";
const PROBE_TOOL = "look_up";
const FORWARD_PROBES: Readonly<Record<ChatDeltaKey, ForwardProbe | null>> = {
  role: { deltas: [{ [CHAT_DELTA_KEY.role]: "assistant", content: FORWARDED_WORDS }], surfaced: (turn) => turn.reply === FORWARDED_WORDS },
  content: { deltas: [{ [CHAT_DELTA_KEY.content]: FORWARDED_WORDS }], surfaced: (turn) => turn.reply === FORWARDED_WORDS },
  [CHAT_DELTA_KEY.reasoningContent]: {
    deltas: [{ [CHAT_DELTA_KEY.reasoningContent]: "Thinking it over." }, { content: FORWARDED_WORDS }],
    surfaced: (turn) => turn.reasoning === "Thinking it over.",
  },
  reasoning: {
    deltas: [{ [CHAT_DELTA_KEY.reasoning]: "Thinking it over." }, { content: FORWARDED_WORDS }],
    surfaced: (turn) => turn.reasoning === "Thinking it over.",
  },
  [CHAT_DELTA_KEY.toolCalls]: {
    deltas: [
      {
        [CHAT_DELTA_KEY.toolCalls]: [{ index: 0, id: "call-1", type: "function", function: { name: PROBE_TOOL, arguments: '{"q":"lake"}' } }],
      },
    ],
    surfaced: (turn) => turn.toolCalls?.some((call) => call.name === PROBE_TOOL) === true,
  },
  refusal: null,
  [CHAT_DELTA_KEY.reasoningDetails]: null,
  images: null,
  annotations: {
    deltas: [
      {
        content: FORWARDED_WORDS,
        annotations: [{ type: "url_citation", ["url_citation"]: { ["start_index"]: 0, ["end_index"]: 5, url: "https://example.com/a", title: "A" } }],
      },
    ],
    surfaced: (turn) => turn.sources?.some((source) => source.url === "https://example.com/a") === true,
  },
  [CHAT_DELTA_KEY.extraContent]: null,
  index: null,
};

const DIALECT_TABLES: readonly (readonly [ProviderId, ChatDeltaHandling])[] = [
  [OPENAI, OPENAI_DELTA_HANDLING],
  [COMPATIBLE, COMPATIBLE_DELTA_HANDLING],
  [OPENROUTER, ROUTER_DELTA_HANDLING],
];
const FORWARDED_CASES = DIALECT_TABLES.flatMap(([providerId, table]) =>
  CHAT_DELTA_KEYS.filter((key) => table[key].startsWith("forwarded")).map((key) => ({ providerId, key })),
);

test.for(FORWARDED_CASES)("$providerId: the forwarded delta key $key reaches the turn through its SDK", async ({ providerId, key }) => {
  const probe = FORWARD_PROBES[key];
  if (probe === null) {
    throw new Error(`the ${providerId} table forwards ${key}, and no probe states what it carries`);
  }
  const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId }, chatCompletionsSse(probe.deltas)), `${key} on ${providerId}`);
  expect(probe.surfaced(turn)).toBe(true);
  expect(witnessesOf(turn.events).map((witness) => witness.key)).not.toContain(key);
});
