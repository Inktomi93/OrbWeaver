// @subject packages/inference/src/backends/language-model/turn.ts
// A turn that fails mid-stream ends its own request: the reply body is cancelled and the fetch signal aborts before the
// failure leaves the attempt. Otherwise the vendor keeps generating into a socket nobody reads, the caller's later Stop
// reaches nothing, and a pre-commit retry dials a second request while the first is still open. Entry: the executor's
// chat turn on the router's chat route, the router's bytes scripted as a body that never closes on its own.
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, observeRuntimeTimers, wireConnection } from "../../roles/runtime.fixtures.ts";

const REQUEST_TIMEOUT_MS = 50;
const MODEL = "openai/gpt-5.5";
const EVENT_STREAM = { "content-type": "text/event-stream" };

function chunk(delta: Record<string, unknown>): string {
  return `data: ${JSON.stringify({ id: "gen-scripted", object: "chat.completion.chunk", created: 1, model: MODEL, choices: [{ index: 0, delta, ["finish_reason"]: null }] })}\n\n`;
}

const GREETING = chunk({ role: "assistant", content: "Hello" });
const ROLE_ONLY = chunk({ role: "assistant" });
// One frame the SDK cannot parse: it emits an `error` part and keeps reading, so only the fold's own failure ends the turn.
const MALFORMED = "data: {this is not json}\n\n";
const MORE = chunk({ content: " and more" });
// The router's mid-stream failure: an error frame on a 200 stream, a retryable server error.
const UPSTREAM_FAILED = `data: ${JSON.stringify({ error: { message: "upstream overloaded", code: 502 } })}\n\n`;

interface ScriptedRequest {
  readonly signal: AbortSignal | undefined;
  readonly cancelled: () => boolean;
}

/** A 200 stream that sends `frames` and then holds open until cancelled, recording the request's signal and the cancel. */
function holdingOpen(frames: string, init: RequestInit | undefined, requests: ScriptedRequest[]): Response {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(frames));
    },
    cancel() {
      cancelled = true;
    },
  });
  requests.push({ signal: init?.signal ?? undefined, cancelled: () => cancelled });
  return new Response(body, { status: 200, headers: EVENT_STREAM });
}

async function routerTurn(root: Awaited<ReturnType<typeof createRuntimeRoot>>, signal: AbortSignal): Promise<unknown> {
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENROUTER_PROVIDER_ID,
    model: MODEL,
    api: "chat-completions",
    capability: generationCapability(),
    declaredFeatures: { requestTimeoutMs: REQUEST_TIMEOUT_MS },
  });
  return root.app.runtime.executor.runChatTurn({
    signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Say hello." }] }],
  });
}

test("a turn whose stream fails after a delta cancels the reply body and aborts the request before it settles", async () => {
  const requests: ScriptedRequest[] = [];
  const caller = new AbortController();
  await using root = await createRuntimeRoot({
    timers: observeRuntimeTimers().timers,
    providerFetch: (_url, init) => Promise.resolve(holdingOpen(GREETING + MALFORMED + MORE, init, requests)),
  });

  const failure = await routerTurn(root, caller.signal).then(
    () => null,
    (error: unknown) => error,
  );

  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "invalid" });
  expect(requests).toHaveLength(1);
  expect(requests[0]?.cancelled()).toBe(true);
  expect(requests[0]?.signal?.aborted).toBe(true);
  // The control: the caller never cancelled, so the abort is the failed attempt's own.
  expect(caller.signal.aborted).toBe(false);
});

test("a turn whose stream fails before any part has ended the first request by the time it asks for the retry window", async () => {
  const requests: ScriptedRequest[] = [];
  const timer = observeRuntimeTimers();
  const caller = new AbortController();
  await using root = await createRuntimeRoot({
    timers: timer.timers,
    providerFetch: (_url, init) => Promise.resolve(holdingOpen(ROLE_ONLY + UPSTREAM_FAILED + MORE, init, requests)),
  });
  const outcome = routerTurn(root, caller.signal);
  try {
    await timer.next((window) => window.ms !== REQUEST_TIMEOUT_MS, caller.signal);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.cancelled()).toBe(true);
    expect(requests[0]?.signal?.aborted).toBe(true);
  } finally {
    caller.abort();
    await outcome.catch(() => undefined);
  }
});
