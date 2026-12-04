// @subject tests/inference-next/parity/register.ts
// The executable half of the 4714, 4715 and 4716 register entries. Each drives the same scripted vendor bytes through
// BOTH packages' production executors and states what the register expects of each: a refusal that names itself, never
// an empty answer. Each package keeps its own mirrored case under `tests/*/backends`; this file is where the harness
// shows the two columns agreeing, so a port that re-inherits an empty answer fails here on its own side.
import { expect, test } from "@orb/testkit/node";
import { googleChatTurn as oldGoogleChat, googleImageRejection as oldGoogleImage } from "../../inference/backends/google/chat-stream.fixtures.ts";
import type { ResponsesFrame } from "../../inference/backends/openai-compat/refusal-frames.fixtures.ts";
import {
  OPENAI as OLD_OPENAI,
  OPENROUTER as OLD_OPENROUTER,
  chatCompletionsSse as oldChatSse,
  scriptedTurn as oldCompatTurn,
  responsesSse as oldResponsesSse,
} from "../../inference/backends/openai-compat/refusal-frames.fixtures.ts";
import { googleChatTurn as nextGoogleChat, googleImageRejection as nextGoogleImage } from "../backends/google/chat-stream.fixtures.ts";
import {
  OPENAI as NEXT_OPENAI,
  OPENROUTER as NEXT_OPENROUTER,
  chatCompletionsSse as nextChatSse,
  scriptedTurn as nextCompatTurn,
  responsesSse as nextResponsesSse,
} from "../backends/openai-compat/refusal-frames.fixtures.ts";

const REFUSAL_WORDS = "I can't help with that.";

/** What a turn must show for a refusal, read off either package's result without naming either package's types. */
interface Outcome {
  readonly turn:
    | {
        readonly finishReason: string | null;
        readonly reply: string;
        readonly events: readonly { readonly kind: string; readonly explanation?: string | null }[];
      }
    | undefined;
  readonly rejection: { readonly kind: string; readonly message: string } | undefined;
}

/** The three routes the cases drive, named once and mapped onto each package's own fixture route below. */
const CHAT_ROUTES = ["openai", "openrouter"] as const;
const RESPONSES_ROUTE = "responses";
type Route = (typeof CHAT_ROUTES)[number] | typeof RESPONSES_ROUTE;

interface Column {
  readonly name: "old" | "next";
  readonly compat: (route: Route, sse: string) => Promise<Outcome>;
  readonly google: (frames: readonly unknown[]) => Promise<Outcome>;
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
    googleImage: nextGoogleImage,
    chatSse: nextChatSse,
    responsesSse: nextResponsesSse,
  },
];

function refusedTurn(outcome: Outcome, label: string): NonNullable<Outcome["turn"]> {
  if (outcome.turn === undefined) {
    throw new Error(`${label}: the turn was refused outright with ${outcome.rejection?.message ?? "no reason"}`);
  }
  return outcome.turn;
}

test.for(COLUMNS)("4714: $name package refuses an unmodelled Responses output item by name and route", async (column) => {
  const future = { type: "future_item", id: "fi-1", payload: "lost words" };
  const sse = column.responsesSse([
    { type: "response.output_item.added", ["output_index"]: 0, item: future },
    { type: "response.output_item.done", ["output_index"]: 0, item: future },
  ]);
  const { turn, rejection } = await column.compat(RESPONSES_ROUTE, sse);
  expect(turn, "the turn must not resolve with the item dropped").toBeUndefined();
  expect(rejection?.kind).toBe("invalid");
  expect(rejection?.message).toMatch(/the openai-compat \/responses wire received the unmodelled output item type "future_item"/u);
});

test.for(COLUMNS)("4715: $name package turns each OpenAI refusal spelling into a refusal event, and refuses an unknown delta key", async (column) => {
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

  const unknown = await column.compat("openai", column.chatSse([{ role: "assistant", ["future_channel"]: "lost words" }]));
  expect(unknown.turn, "the turn must not resolve with the key dropped").toBeUndefined();
  expect(unknown.rejection?.message).toMatch(/the delta key "future_channel"/u);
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
