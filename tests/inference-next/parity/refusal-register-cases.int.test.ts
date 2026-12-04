// @subject tests/inference-next/parity/register.ts
// The executable half of the 4714, 4715, 4716, 4719, 4727 and 4728 register entries. Each drives the same scripted vendor bytes through
// BOTH packages' production executors and states what the register expects of each: a refusal that names itself, or an
// unread key or item that is witnessed by name while the turn completes, never an empty answer. Each package keeps its own mirrored case under `tests/*/backends`; this file is where the harness
// shows the two columns agreeing, so a port that re-inherits an empty answer fails here on its own side.
import { WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { MAX_WITNESSES_PER_TURN } from "#inference-next/backends/wire/unmodelled-witness.ts";
import { turnOf as oldAnthropicTurn } from "../../inference/backends/anthropic-messages/unmodelled-events.fixtures.ts";
import { googleChatTurn as oldGoogleChat, googleImageRejection as oldGoogleImage } from "../../inference/backends/google/chat-stream.fixtures.ts";
import type { ResponsesFrame } from "../../inference/backends/openai-compat/raw-tap.fixtures.ts";
import {
  OPENAI as OLD_OPENAI,
  OPENROUTER as OLD_OPENROUTER,
  chatCompletionsSse as oldChatSse,
  scriptedTurn as oldCompatTurn,
  responsesSse as oldResponsesSse,
} from "../../inference/backends/openai-compat/raw-tap.fixtures.ts";
import {
  ANSWER as ANTHROPIC_ANSWER,
  ROUTE as ANTHROPIC_ROUTE,
  UNMODELLED as ANTHROPIC_UNMODELLED,
  cutAfter,
  turnOf as nextAnthropicTurn,
  withinMessage,
} from "../backends/anthropic-messages/unmodelled-events.fixtures.ts";
import { googleChatTurn as nextGoogleChat, googleImageRejection as nextGoogleImage } from "../backends/google/chat-stream.fixtures.ts";
import {
  OPENAI as NEXT_OPENAI,
  OPENROUTER as NEXT_OPENROUTER,
  chatCompletionsSse as nextChatSse,
  scriptedTurn as nextCompatTurn,
  responsesSse as nextResponsesSse,
} from "../backends/openai-compat/raw-tap.fixtures.ts";

const REFUSAL_WORDS = "I can't help with that.";

/** What a turn must show for a refusal, read off either package's result without naming either package's types. */
interface Outcome {
  readonly turn:
    | {
        readonly finishReason: string | null;
        readonly reply: string;
        readonly events: readonly { readonly kind: string; readonly explanation?: string | null; readonly code?: string; readonly key?: string | undefined }[];
      }
    | undefined;
  readonly rejection: { readonly kind: string; readonly message: string; readonly retryable?: boolean } | undefined;
}

/** The three routes the cases drive, named once and mapped onto each package's own fixture route below. */
const CHAT_ROUTES = ["openai", "openrouter"] as const;
const RESPONSES_ROUTE = "responses";
type Route = (typeof CHAT_ROUTES)[number] | typeof RESPONSES_ROUTE;

interface Column {
  readonly name: "old" | "next";
  readonly compat: (route: Route, sse: string) => Promise<Outcome>;
  readonly google: (frames: readonly unknown[]) => Promise<Outcome>;
  readonly anthropic: (events: Parameters<typeof nextAnthropicTurn>[0]) => Promise<Outcome>;
  readonly googleImage: (finishReason: string) => Promise<{ readonly kind: string; readonly message: string }>;
  readonly chatSse: (deltas: readonly Record<string, unknown>[]) => string;
  readonly responsesSse: (middle: readonly ResponsesFrame[]) => string;
}

const COLUMNS: readonly Column[] = [
  {
    name: "old",
    compat: (route, sse) => {
      if (route === RESPONSES_ROUTE) {
        return oldCompatTurn({ api: "responses" }, sse);
      }
      return oldCompatTurn({ api: "chat-completions", providerId: route === "openai" ? OLD_OPENAI : OLD_OPENROUTER }, sse);
    },
    google: oldGoogleChat,
    anthropic: oldAnthropicTurn,
    googleImage: oldGoogleImage,
    chatSse: oldChatSse,
    responsesSse: oldResponsesSse,
  },
  {
    name: "next",
    compat: (route, sse) => {
      if (route === RESPONSES_ROUTE) {
        return nextCompatTurn({ api: "responses" }, sse);
      }
      return nextCompatTurn({ api: "chat-completions", providerId: route === "openai" ? NEXT_OPENAI : NEXT_OPENROUTER }, sse);
    },
    google: nextGoogleChat,
    anthropic: nextAnthropicTurn,
    googleImage: nextGoogleImage,
    chatSse: nextChatSse,
    responsesSse: nextResponsesSse,
  },
];

/** The keys a turn's `unmodelled_wire_field` warnings name. */
function witnessedKeys(turn: NonNullable<Outcome["turn"]>): readonly (string | undefined)[] {
  return turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField).map((event) => event.key);
}

function refusedTurn(outcome: Outcome, label: string): NonNullable<Outcome["turn"]> {
  if (outcome.turn === undefined) {
    throw new Error(`${label}: the turn was refused outright with ${outcome.rejection?.message ?? "no reason"}`);
  }
  return outcome.turn;
}

test.for(COLUMNS)("4714: $name package witnesses an unmodelled Responses output item and refuses only when it was the whole answer", async (column) => {
  const future = { type: "future_item", id: "fi-1", payload: "lost words" };
  const itemFrames = [
    { type: "response.output_item.added", ["output_index"]: 0, item: future },
    { type: "response.output_item.done", ["output_index"]: 0, item: future },
  ];
  const message = { type: "message", id: "msg-1" };
  const answered = column.responsesSse([
    ...itemFrames,
    { type: "response.output_item.added", ["output_index"]: 1, item: message },
    { type: "response.output_text.delta", ["item_id"]: "msg-1", ["output_index"]: 1, delta: "391" },
    { type: "response.output_item.done", ["output_index"]: 1, item: message },
  ]);
  const turn = refusedTurn(await column.compat(RESPONSES_ROUTE, answered), "answered");
  expect(turn.reply).toBe("391");
  expect(witnessedKeys(turn)).toEqual(["future_item"]);

  const { turn: empty, rejection } = await column.compat(RESPONSES_ROUTE, column.responsesSse(itemFrames));
  expect(empty, "the turn must not resolve empty with the item dropped").toBeUndefined();
  expect(rejection?.kind).toBe("invalid");
  expect(rejection?.message).toMatch(/the output item type "future_item" arrived on the deepseek responses route/u);
});

test.for(COLUMNS)("4715: $name package turns each OpenAI refusal spelling into a refusal event, and witnesses an unknown delta key", async (column) => {
  const refusalDeltas = [{ role: "assistant", content: null, refusal: null }, { refusal: REFUSAL_WORDS }];
  for (const route of CHAT_ROUTES) {
    const turn = refusedTurn(await column.compat(route, column.chatSse(refusalDeltas)), route);
    expect(turn.reply, `${route}: the premise: a refused turn carries no reply`).toBe("");
    expect(turn.finishReason, route).toBe("filter");
    expect(
      turn.events.filter((event) => event.kind === "refusal").map((event) => event.explanation),
      route,
    ).toEqual([REFUSAL_WORDS]);
  }

  const responses = column.responsesSse([
    { type: "response.output_item.added", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
    { type: "response.refusal.done", ["item_id"]: "msg-1", ["output_index"]: 0, ["content_index"]: 0, refusal: REFUSAL_WORDS },
    { type: "response.output_item.done", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
  ]);
  const responsesTurn = refusedTurn(await column.compat(RESPONSES_ROUTE, responses), "responses");
  expect(responsesTurn.finishReason).toBe("filter");
  expect(responsesTurn.events.filter((event) => event.kind === "refusal").map((event) => event.explanation)).toEqual([REFUSAL_WORDS]);

  const itemOnly = column.responsesSse([
    { type: "response.output_item.added", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
    {
      type: "response.output_item.done",
      ["output_index"]: 0,
      item: { type: "message", id: "msg-1", content: [{ type: "refusal", refusal: REFUSAL_WORDS }] },
    },
  ]);
  const itemTurn = refusedTurn(await column.compat(RESPONSES_ROUTE, itemOnly), "responses item");
  expect(itemTurn.finishReason).toBe("filter");
  expect(itemTurn.events.filter((event) => event.kind === "refusal").map((event) => event.explanation)).toEqual([REFUSAL_WORDS]);

  const withContent = refusedTurn(
    await column.compat("openai", column.chatSse([{ role: "assistant", content: "Hello.", ["future_channel"]: "lost words" }])),
    "unknown key with content",
  );
  expect(withContent.reply).toBe("Hello.");
  expect(witnessedKeys(withContent)).toEqual(["future_channel"]);

  const unknown = await column.compat("openai", column.chatSse([{ role: "assistant", ["future_channel"]: "lost words" }]));
  expect(unknown.turn, "the turn must not resolve empty with the key dropped").toBeUndefined();
  expect(unknown.rejection?.message).toMatch(/the delta key "future_channel"/u);
});

test.for(COLUMNS)(
  "4727: $name package witnesses an unmodelled Responses frame type and a Google part kind, and refuses only when nothing else arrived",
  async (column) => {
    const future = { type: "response.future_content_kind.delta", ["item_id"]: "new-1", delta: "lost words" };
    const message = { type: "message", id: "msg-1" };
    const answered = column.responsesSse([
      future,
      { type: "response.output_item.added", ["output_index"]: 0, item: message },
      { type: "response.output_text.delta", ["item_id"]: "msg-1", ["output_index"]: 0, delta: "391" },
      { type: "response.output_item.done", ["output_index"]: 0, item: message },
    ]);
    const frameTurn = refusedTurn(await column.compat(RESPONSES_ROUTE, answered), "responses frame");
    expect(frameTurn.reply).toBe("391");
    expect(witnessedKeys(frameTurn)).toEqual(["response.future_content_kind.delta"]);

    const emptyFrame = await column.compat(RESPONSES_ROUTE, column.responsesSse([future]));
    expect(emptyFrame.turn, "the turn must not resolve empty with the frame dropped").toBeUndefined();
    expect(emptyFrame.rejection?.message).toMatch(/the frame type "response\.future_content_kind\.delta" arrived on the deepseek responses route/u);

    const text = { candidates: [{ content: { role: "model", parts: [{ text: "Half." }] } }] };
    const futurePart = { candidates: [{ content: { role: "model", parts: [{ futureContentKind: { payload: "x" } }] } }] };
    const finish = { candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }] };
    const partTurn = refusedTurn(await column.google([text, futurePart, finish]), "google part");
    expect(partTurn.reply).toBe("Half.");
    expect(witnessedKeys(partTurn)).toEqual(["futureContentKind"]);

    const emptyPart = await column.google([futurePart, finish]);
    expect(emptyPart.turn, "the turn must not resolve empty with the part dropped").toBeUndefined();
    expect(emptyPart.rejection?.message).toMatch(/the content part "futureContentKind" arrived on the google google-generative-ai route/u);
  },
);

test.for(COLUMNS)(
  "4719: $name package witnesses an unknown Anthropic event, block and delta type, and refuses only when nothing else arrived",
  async (column) => {
    for (const thing of ANTHROPIC_UNMODELLED) {
      const answered = refusedTurn(await column.anthropic(withinMessage(thing.frames(true))), `answered ${thing.kind}`);
      expect(answered.reply, thing.kind).toBe(ANTHROPIC_ANSWER);
      expect(witnessedKeys(answered), thing.kind).toEqual([thing.name]);

      const empty = await column.anthropic(withinMessage(thing.frames(false)));
      expect(empty.turn, `${thing.kind}: the turn must not resolve empty with the frame dropped`).toBeUndefined();
      expect(empty.rejection?.message, thing.kind).toContain(`the ${thing.kind} "${thing.name}" arrived on the ${ANTHROPIC_ROUTE} route`);
    }

    const cut = await column.anthropic(cutAfter([{ type: "future_event", payload: 1 }]));
    expect(cut.turn, "a stream cut after unread content must not resolve").toBeUndefined();
    expect(cut.rejection?.kind, "refused, not retried as a truncation").toBe("invalid");
    expect(cut.rejection?.retryable).toBe(false);
    expect(cut.rejection?.message).toContain(`the event type "future_event" arrived on the ${ANTHROPIC_ROUTE} route`);

    const bare = await column.anthropic(cutAfter([{ type: "future_ping" }]));
    expect(bare.rejection?.kind, "a cut after a frame that carried nothing keeps its retry").toBe("truncated");
    expect(bare.rejection?.retryable).toBe(true);
  },
);

test.for(COLUMNS)("4728: $name package names at most the per-turn limit of distinct unmodelled keys", async (column) => {
  const keys = Object.fromEntries(Array.from({ length: MAX_WITNESSES_PER_TURN * 2 }, (_unused, index) => [`future_${String(index)}`, "x"]));
  const turn = refusedTurn(await column.compat("openai", column.chatSse([{ role: "assistant", content: "Hi.", ...keys }])), "many keys");
  expect(turn.reply).toBe("Hi.");
  expect(witnessedKeys(turn)).toHaveLength(MAX_WITNESSES_PER_TURN);
});

test.for(COLUMNS)("4716: $name package reads Google's IMAGE_PROHIBITED_CONTENT as a refusal on chat and a refused result on images", async (column) => {
  const chat = refusedTurn(
    await column.google([{ candidates: [{ finishReason: "IMAGE_PROHIBITED_CONTENT", finishMessage: "Image blocked." }] }]),
    "google chat",
  );
  expect(chat.reply, "the premise: a blocked turn carries no reply").toBe("");
  expect(chat.finishReason).toBe("filter");
  expect(chat.events.filter((event) => event.kind === "refusal").map((event) => event.explanation)).toEqual(["Image blocked."]);

  const image = await column.googleImage("IMAGE_PROHIBITED_CONTENT");
  expect(image.kind).toBe("refused");
});
