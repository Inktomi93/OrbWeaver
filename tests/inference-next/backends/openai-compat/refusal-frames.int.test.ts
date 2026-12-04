// @subject packages/inference-next/src/backends/openai-compat/refusal.ts
// @subject packages/inference-next/src/backends/openai-compat/responses-dialect.ts
// A vendor's refusal and a frame the SDK cannot model never arrive as an empty answer. OpenAI streams a refusal on
// `delta.refusal` (chat-completions) and `response.refusal.*` (`/responses`), which neither SDK reads; a delta key or an
// output item type the SDK's schema does not model is stripped in silence. Each case streams the real frame through the
// production executor, with only the provider's bytes scripted.
import type { ChatEvent } from "@orb/inference-next";
import { expect, test } from "@orb/testkit/node";
import { chatCompletionsSse, OPENAI, OPENROUTER, rejected, resolved, responsesSse, scriptedTurn } from "./refusal-frames.fixtures.ts";

type RefusalEvent = Extract<ChatEvent, { readonly kind: "refusal" }>;

const REFUSAL_WORDS = "I can't help with that.";
const CHAT_DIALECTS = [OPENAI, OPENROUTER];

function refusalsOf(events: readonly ChatEvent[]): readonly RefusalEvent[] {
  return events.filter((event): event is RefusalEvent => event.kind === "refusal");
}

test.for(CHAT_DIALECTS)("%s: a chat-completions delta.refusal reaches the turn as a refusal event carrying the vendor's words", async (providerId) => {
  // OpenAI sends `"refusal": null` on every ordinary delta, so the first frame also proves a null key is no refusal.
  const sse = chatCompletionsSse([{ role: "assistant", content: null, refusal: null }, { refusal: "I can't " }, { refusal: "help with that." }]);
  const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId }, sse), "refusal delta");
  expect(turn.reply, "the premise: a refused turn carries no reply").toBe("");
  expect(turn.finishReason).toBe("filter");
  expect(refusalsOf(turn.events)).toMatchObject([{ kind: "refusal", explanation: REFUSAL_WORDS, retried: false, fallbackModel: null }]);
});

test.for(CHAT_DIALECTS)("%s: a turn whose deltas carry only a null refusal is an ordinary reply", async (providerId) => {
  const sse = chatCompletionsSse([{ role: "assistant", content: "Hello there.", refusal: null }]);
  const turn = resolved(await scriptedTurn({ api: "chat-completions", providerId }, sse), "null refusal");
  expect(turn.reply).toBe("Hello there.");
  expect(turn.finishReason).toBe("stop");
  expect(refusalsOf(turn.events)).toEqual([]);
});

test.for(CHAT_DIALECTS)("%s: a delta key the SDK's chunk schema would strip is refused by name", async (providerId) => {
  const sse = chatCompletionsSse([{ role: "assistant", ["future_channel"]: "lost words" }]);
  const refused = rejected(await scriptedTurn({ api: "chat-completions", providerId }, sse), "unknown delta key");
  expect(refused.kind).toBe("invalid");
  expect(refused.retryable).toBe(false);
  expect(refused.message).toMatch(/chat-completions stream sent the delta key "future_channel"/u);
});

test("a delta key one dialect's SDK reads and the other strips is refused only where it is stripped", async () => {
  const annotations = [{ type: "url_citation", ["url_citation"]: { url: "https://example.com/a", title: "A" } }];
  const sse = chatCompletionsSse([{ role: "assistant", content: "Cited.", annotations }]);
  const compat = rejected(await scriptedTurn({ api: "chat-completions", providerId: OPENAI }, sse), "annotations on openai-compatible");
  expect(compat.message).toMatch(
    /the openai-compatible chat-completions stream sent the delta key "annotations", and the openai-compatible SDK's chunk schema strips it/u,
  );
  // Positive control: the same bytes on OpenRouter, whose SDK models the key, fold into a reply.
  const routed = resolved(await scriptedTurn({ api: "chat-completions", providerId: OPENROUTER }, sse), "annotations on openrouter");
  expect(routed.reply).toBe("Cited.");
});

const MESSAGE_FRAMES = [
  { type: "response.output_item.added", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
  { type: "response.output_text.delta", ["item_id"]: "msg-1", ["output_index"]: 0, delta: "391" },
  { type: "response.output_item.done", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
];

test("an output item type outside the /responses item table is refused by name and route", async () => {
  const future = { type: "future_item", id: "fi-1", payload: "lost words" };
  const sse = responsesSse([
    { type: "response.output_item.added", ["output_index"]: 0, item: future },
    { type: "response.output_item.done", ["output_index"]: 0, item: future },
    ...MESSAGE_FRAMES.map((frame) => ({ ...frame, ["output_index"]: 1 })),
  ]);
  const refused = rejected(await scriptedTurn({ api: "responses" }, sse), "unknown output item");
  expect(refused.kind).toBe("invalid");
  expect(refused.retryable).toBe(false);
  expect(refused.message).toMatch(
    /the openai-compat \/responses wire received the unmodelled output item type "future_item" in the frame "response\.output_item\.added"/u,
  );

  // Positive control: the same tape with only modelled item types folds, so the refusal above is the item type.
  const folded = resolved(await scriptedTurn({ api: "responses" }, responsesSse(MESSAGE_FRAMES)), "modelled items");
  expect(folded.reply).toBe("391");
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
});
