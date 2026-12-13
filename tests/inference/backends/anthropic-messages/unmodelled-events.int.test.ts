// @subject packages/inference/src/backends/anthropic-messages/events.ts
// The SDK's Anthropic stream schema is a closed union, so an event type, a content block type or a delta type it does not
// model is a parse miss that fails the turn. A vendor adding one must not break a route (standard 6 in `docs/law/inference-model-facts-detail.md`): the SDK never sees
// the frame, the turn completes and carries an `unmodelled_wire_field` warning naming the thing and the route, and the turn
// is refused only when it ended with no content. Each case streams the real bytes through the production executor, with
// only the provider's reply scripted.
import { setImmediate } from "node:timers/promises";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { ChatResult } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { AnthropicStreamEvent } from "@orb/testkit/node/helpers";
import { messageEnd, messageStart, textBlock, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

// One chat turn on the direct Anthropic wire against a scripted SSE reply. A provider rejection is RETURNED rather than
// thrown, so a case reads the typed failure and a resolved case reads the turn.

const MODEL = "claude-opus-5-5";
const ANSWER = "the answer";
const ROUTE = { provider: "anthropic", api: "anthropic-messages" };
/** The route as a refusal names it in prose. */
const ROUTE_NAMED = "anthropic anthropic-messages";

/** A stream frame the SDK's typed events cannot spell: only the type is stated. */
interface Frame {
  readonly type: string;
  readonly [key: string]: unknown;
}

type Scripted = AnthropicStreamEvent | Frame;

/** One thing the vendor sends that the SDK does not model, in the stream position that makes it that kind. */
interface Unmodelled {
  readonly kind: "event type" | "content block type" | "delta type";
  readonly name: string;
  /** The frames that carry it, inside an open message; `answer` says whether the text block holding it also streams words. */
  readonly frames: (answer: boolean) => readonly Scripted[];
}

const UNMODELLED: readonly Unmodelled[] = [
  { kind: "event type", name: "future_event", frames: (answer) => [...textBlock(0, ...(answer ? [ANSWER] : [])), { type: "future_event", payload: 1 }] },
  {
    kind: "content block type",
    name: "future_block",
    frames: (answer) => [
      ...textBlock(0, ...(answer ? [ANSWER] : [])),
      { type: "content_block_start", index: 1, ["content_block"]: { type: "future_block", payload: "x" } },
      { type: "content_block_delta", index: 1, delta: { type: "future_delta", payload: "x" } },
      { type: "content_block_stop", index: 1 },
    ],
  },
  {
    kind: "delta type",
    name: "future_delta",
    frames: (answer) => [
      { type: "content_block_start", index: 0, ["content_block"]: { type: "text", text: "", citations: null } },
      ...(answer ? [{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: ANSWER } }] : []),
      { type: "content_block_delta", index: 0, delta: { type: "future_delta", payload: "x" } },
      { type: "content_block_stop", index: 0 },
    ],
  },
];

/** Longer than the retry loop's longest backoff, so one advance releases any sleep it is parked in. */
const BACKOFF_RELEASE_MS = 60_000;

interface Turned {
  readonly turn: ChatResult | undefined;
  readonly rejection: ProviderError | undefined;
  /** How many times the scripted service was asked: more than one means the turn was retried. */
  readonly requests: number;
}

async function turnOf(events: readonly Scripted[]): Promise<Turned> {
  const body = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
  let requests = 0;
  await using root = await createRuntimeRoot({
    providerFetch: () => {
      requests += 1;
      return Promise.resolve(new Response(body, { headers: { "content-type": "text/event-stream" } }));
    },
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "anthropic", model: MODEL, baseUrl: null, key: "sk-ant-not-a-real-key" });
  // The root's timers are controlled: a retryable failure parks in its backoff until the clock moves, so the clock is
  // moved until the turn settles, and the retry loop's own attempt cap is what ends it.
  const settled = { done: false };
  const running = root.app.runtime.executor
    .runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
    })
    .then(
      (turn) => ({ turn }),
      (error: unknown) => ({ error }),
    )
    .finally(() => {
      settled.done = true;
    });
  while (!settled.done) {
    root.timers.advance(BACKOFF_RELEASE_MS);
    await setImmediate();
  }
  const outcome = await running;
  if ("turn" in outcome) {
    return { turn: outcome.turn, rejection: undefined, requests };
  }
  if (outcome.error instanceof ProviderError) {
    return { turn: undefined, rejection: outcome.error, requests };
  }
  throw new Error(`the turn rejected with a non-provider failure: ${String(outcome.error)}`, { cause: outcome.error });
}

const withinMessage = (frames: readonly Scripted[]): readonly Scripted[] => [messageStart(MODEL), ...frames, ...messageEnd({ stopReason: "end_turn" })];

/** A message that opens, carries `frames` and is cut off: the stream has no `message_stop`. */
const cutAfter = (frames: readonly Scripted[]): readonly Scripted[] => [messageStart(MODEL), ...frames];

test.for(UNMODELLED)("an unmodelled $kind beside an answer is witnessed by name and route, and the turn completes", async (thing) => {
  const { turn, rejection } = await turnOf(withinMessage(thing.frames(true)));
  expect(rejection, "the SDK must not see the frame").toBeUndefined();
  expect(turn?.reply, "the answer the SDK did read survives the unread frame").toBe(ANSWER);
  expect(turn?.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField)).toMatchObject([
    { key: thing.name, route: ROUTE },
  ]);
});

test.for(UNMODELLED)("a turn that ends with no content after an unmodelled $kind is refused naming it and the route", async (thing) => {
  const { turn, rejection } = await turnOf(withinMessage(thing.frames(false)));
  expect(turn, "the turn must not resolve empty with the frame dropped").toBeUndefined();
  expect(rejection?.kind).toBe("invalid");
  expect(rejection?.retryable).toBe(false);
  expect(rejection?.message).toContain(`the ${thing.kind} "${thing.name}" arrived on the ${ROUTE_NAMED} route`);
});

// The finish the vendor classified is never replaced by the witness: the cap already says why the turn has no content.
test.for(UNMODELLED)("a turn the output cap ends with no content after an unmodelled $kind reports the cap, with the thing warned", async (thing) => {
  const { turn, rejection } = await turnOf([messageStart(MODEL), ...thing.frames(false), ...messageEnd({ stopReason: "max_tokens" })]);
  expect(rejection, "the cap explains the empty turn").toBeUndefined();
  expect(turn?.finishReason).toBe("length");
  expect(turn?.reply).toBe("");
  expect(turn?.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField)).toMatchObject([
    { key: thing.name, route: ROUTE },
  ]);
});

// A stream cut after the screen withheld content it could not read: the SDK reads what is left as a plain truncation,
// which is retried into the same frame, so the turn is refused instead. A bare unmodelled event carried no content, so a
// cut after only that keeps the cut's own retry.
test.for([
  {
    what: "an unmodelled block that never closes",
    frames: [{ type: "content_block_start", index: 0, ["content_block"]: { type: "future_block" } }],
    kind: "content block type",
    name: "future_block",
  },
  {
    what: "an unmodelled delta",
    frames: [
      { type: "content_block_start", index: 0, ["content_block"]: { type: "text", text: "", citations: null } },
      { type: "content_block_delta", index: 0, delta: { type: "future_delta", payload: "x" } },
    ],
    kind: "delta type",
    name: "future_delta",
  },
  { what: "an unmodelled event that carried content", frames: [{ type: "future_event", payload: 1 }], kind: "event type", name: "future_event" },
] as const)("a stream that ends after $what is refused naming it and is not retried", async ({ frames, kind, name }) => {
  const { turn, rejection, requests } = await turnOf(cutAfter(frames));
  expect(turn, "the cut stream must not resolve").toBeUndefined();
  expect(rejection?.kind).toBe("invalid");
  expect(rejection?.retryable).toBe(false);
  expect(rejection?.message).toContain(`the ${kind} "${name}" arrived on the ${ROUTE_NAMED} route`);
  expect(requests, "a redial would meet the same frame").toBe(1);
});

test("a stream that ends after a bare unmodelled event keeps the cut's retry", async () => {
  const { turn, rejection, requests } = await turnOf(cutAfter([{ type: "future_ping" }]));
  expect(turn).toBeUndefined();
  expect(rejection?.kind).toBe("truncated");
  expect(rejection?.retryable).toBe(true);
  expect(requests, "the cut was retried").toBeGreaterThan(1);
});

// Positive control: the same scripted service and the same harness on a tape of modelled events folds the turn with no
// witness, so the cases above are the unknown frames and not the harness failing on every stream.
test("the same service with modelled events folds the turn and witnesses nothing", async () => {
  const { turn, rejection } = await turnOf(withinMessage(textBlock(0, ANSWER)));
  expect(rejection).toBeUndefined();
  expect(turn?.reply).toBe(ANSWER);
  expect(present(turn).events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.unmodelledWireField }));
});
