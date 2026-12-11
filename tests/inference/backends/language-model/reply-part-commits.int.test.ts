// @subject packages/inference/src/backends/language-model/turn.ts
// Any reply part commits a chat turn's attempt, a picture as much as a text delta: a stream that fails after a part
// arrived settles as a failure, because a redial would buy the reply twice. A stream that fails the same way before any
// part is redialed after the pre-commit backoff. Entry: the executor's chat turn on the router's chat route, the router's bytes
// scripted; the backoff is read off the runtime's timer harness, whose windows never fire on their own.
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, observeRuntimeTimers, wireConnection } from "../../roles/runtime.fixtures.ts";

const REQUEST_TIMEOUT_MS = 50;
const MODEL = "google/gemini-3.8-flash-image";
const EVENT_STREAM = { "content-type": "text/event-stream" };

function chunk(delta: Record<string, unknown>): string {
  return `data: ${JSON.stringify({ id: "gen-scripted", object: "chat.completion.chunk", created: 1, model: MODEL, choices: [{ index: 0, delta, ["finish_reason"]: null }] })}\n\n`;
}

const PICTURE = chunk({ role: "assistant", images: [{ type: "image_url", ["image_url"]: { url: "data:image/png;base64,aGk=" } }] });
const ROLE_ONLY = chunk({ role: "assistant" });

// The router's mid-stream failure: an error frame on a 200 stream, which reads as a retryable server error.
const UPSTREAM_FAILED = `data: ${JSON.stringify({ error: { message: "upstream overloaded", code: 502 } })}\n\n`;

/** A stream that sends `head` and then the router's mid-stream failure. */
function failedAfter(head: string): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(head + UPSTREAM_FAILED));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: EVENT_STREAM });
}

/** Whether a turn whose stream fails after `head` asks for a pre-commit retry window before it settles. */
async function asksForRetry(head: string): Promise<{ readonly retried: boolean; readonly attempts: number }> {
  const timer = observeRuntimeTimers();
  const cancel = new AbortController();
  let attempts = 0;
  await using root = await createRuntimeRoot({
    timers: timer.timers,
    providerFetch: () => {
      attempts += 1;
      return Promise.resolve(failedAfter(head));
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENROUTER_PROVIDER_ID,
    model: MODEL,
    api: "chat-completions",
    capability: generationCapability(),
    declaredFeatures: { requestTimeoutMs: REQUEST_TIMEOUT_MS },
  });
  const outcome = root.app.runtime.executor.runChatTurn({
    signal: cancel.signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Draw the orb." }] }],
  });
  try {
    const retried = await Promise.race([
      timer.next((window) => window.ms !== REQUEST_TIMEOUT_MS, cancel.signal).then(() => true),
      outcome.then(
        () => false,
        () => false,
      ),
    ]);
    return { retried, attempts };
  } finally {
    cancel.abort();
    await outcome.catch(() => undefined);
  }
}

test("a stream that fails after a reply picture settles without a redial, and one that fails before any part is redialed", async () => {
  expect(await asksForRetry(PICTURE)).toEqual({ retried: false, attempts: 1 });
  // The control: the same failure with no reply part yet waits the backoff for a second attempt.
  expect(await asksForRetry(ROLE_ONLY)).toEqual({ retried: true, attempts: 1 });
});
