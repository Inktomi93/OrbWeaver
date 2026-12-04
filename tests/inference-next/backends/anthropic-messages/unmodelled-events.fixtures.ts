// One chat turn on the direct Anthropic wire against a scripted SSE reply, shared by the unmodelled-event cases and the
// parity register's two-package case. A provider rejection is RETURNED rather than thrown, so a case reads the typed
// failure and a resolved case reads the turn.

import { setImmediate } from "node:timers/promises";
import type { ChatResult } from "@orb/inference-next";
import { ProviderError } from "@orb/inference-next";
import type { AnthropicStreamEvent } from "@orb/testkit/node/helpers";
import { messageEnd, messageStart, textBlock } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const MODEL = "claude-opus-5";
export const ANSWER = "the answer";
export const ROUTE = "anthropic anthropic-messages";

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

export const UNMODELLED: readonly Unmodelled[] = [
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

export interface Turned {
  readonly turn: ChatResult | undefined;
  readonly rejection: ProviderError | undefined;
  /** How many times the scripted service was asked: more than one means the turn was retried. */
  readonly requests: number;
}

export async function turnOf(events: readonly Scripted[]): Promise<Turned> {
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
      api: "anthropic-messages",
      connection,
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

export const withinMessage = (frames: readonly Scripted[]): readonly Scripted[] => [messageStart(MODEL), ...frames, ...messageEnd({ stopReason: "end_turn" })];

/** A message that opens, carries `frames` and is cut off: the stream has no `message_stop`. */
export const cutAfter = (frames: readonly Scripted[]): readonly Scripted[] => [messageStart(MODEL), ...frames];
