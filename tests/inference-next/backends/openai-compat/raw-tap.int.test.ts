// @subject packages/inference-next/src/backends/openai-compat/raw-tap.ts
// @subject packages/inference-next/src/backends/openai-compat/responses-dialect.ts
// What the SDKs strip from a stream is never lost in silence. A refusal is MAPPED onto a refusal event: OpenAI streams
// it on `delta.refusal` (chat-completions), `response.refusal.*` and the refusal parts of a finished message item
// (`/responses`), none of which either SDK reads. A delta key or an output item type no table names is WITNESSED: the
// turn completes and carries a warning naming the key and the route. It is REFUSED only when the turn ended with no
// content after something unread arrived. Each case streams the real frame through the production executor, with only
// the provider's bytes scripted.
import { WARNING_CODE } from "@orb/contracts/inference";
import type { ChatEvent } from "@orb/inference-next";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { PROVIDER_UNMODELLED_EVENT } from "#inference-next/backends/http/provider-log.ts";
import { MAX_WITNESSES_PER_TURN } from "#inference-next/backends/wire/unmodelled-witness.ts";
import { COMPATIBLE, chatCompletionsSse, OPENAI, OPENROUTER, rejected, resolved, responsesSse, scriptedTurn, scriptedTurns } from "./raw-tap.fixtures.ts";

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
  expect(witnessesOf(turn.events)).toMatchObject([{ key: FUTURE_KEY, route: `${providerId} chat-completions` }]);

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

test("a delta key one dialect's SDK reads and the other strips is witnessed only where it is stripped", async () => {
  // The citation as OpenAI sends it, with the span indices its own SDK's chunk schema requires.
  const annotations = [{ type: "url_citation", ["url_citation"]: { ["start_index"]: 0, ["end_index"]: 5, url: "https://example.com/a", title: "A" } }];
  const sse = chatCompletionsSse([{ role: "assistant", content: "Cited.", annotations }]);
  const compat = resolved(await scriptedTurn({ api: "chat-completions", providerId: COMPATIBLE }, sse), "annotations on openai-compatible");
  expect(compat.reply).toBe("Cited.");
  expect(witnessesOf(compat.events)).toMatchObject([{ key: "annotations", route: `${COMPATIBLE} chat-completions` }]);
  // Positive controls: the same bytes on the OpenAI row and on OpenRouter, whose SDKs model the key, carry no witness.
  for (const providerId of [OPENAI, OPENROUTER]) {
    const routed = resolved(await scriptedTurn({ api: "chat-completions", providerId }, sse), `annotations on ${providerId}`);
    expect(routed.reply).toBe("Cited.");
    expect(witnessesOf(routed.events), providerId).toEqual([]);
  }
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
  expect(witnessesOf(turn.events)).toMatchObject([{ key: FUTURE_ITEM, route: "deepseek responses" }]);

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
