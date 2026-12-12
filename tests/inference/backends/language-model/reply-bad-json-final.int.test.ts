// @subject packages/inference/src/backends/openai-compat/response-map.ts
// A reply that declares itself JSON and does not parse followed an answer the server accepted and may have billed, so on a
// connection that reads replies through its own response map the turn refuses on the first attempt as a final failure that
// keeps the status, and never asks for a retry window. A mapped stream the connection drops after its first event fails
// the same way, never as a short answer, and so does a plain stream torn before its first delta. The guard's own outcomes
// are read in `reply-body-guard.test.ts`.
// The pre-commit retry is driven with the runtime's timer harness: the root's own timers never fire in a test.
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, observeRuntimeTimers, wireConnection } from "../../roles/runtime.fixtures.ts";

const REQUEST_TIMEOUT_MS = 50;
const JSON_HEADERS = { "content-type": "application/json" };
const EVENT_STREAM_HEADERS = { "content-type": "text/event-stream" };
const MAP = {
  contentPath: "result.text",
  finishReasonPath: "meta.stop",
  promptTokensPath: "tok.in",
  completionTokensPath: "tok.out",
};
const VALID = `data: ${JSON.stringify({ result: { text: "Answered." }, meta: { stop: "stop" }, tok: { in: 5, out: 2 } })}\n\ndata: [DONE]\n\n`;

interface Attempt {
  readonly status: number;
  readonly body: string | ReadableStream<Uint8Array>;
  readonly headers: Record<string, string>;
}

interface Turn {
  readonly outcome: unknown;
  readonly attempts: number;
  readonly retryWaits: number;
}

/** One chat turn whose attempts answer `answers` in order, on a response-mapped connection unless `mapped` is false: the
 *  turn's outcome, the requests it sent and the retry windows it asked for beside each request's idle window. */
async function turnOn(answer: Attempt | readonly Attempt[], { mapped = true }: { readonly mapped?: boolean } = {}): Promise<Turn> {
  const timer = observeRuntimeTimers();
  let attempts = 0;
  let retryWaits = 0;
  using replies = finiteReplies("attempts", "status" in answer ? [answer] : answer);
  await using root = await createRuntimeRoot({
    timers: timer.timers,
    providerFetch: () => {
      attempts += 1;
      const next = replies.take();
      return Promise.resolve(new Response(next.body, { status: next.status, headers: next.headers }));
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "local-model",
    baseUrl: "http://box.local:8000/v1",
    capability: generationCapability(),
    ...(mapped ? { transport: { responseMap: MAP } } : {}),
    declaredFeatures: { requestTimeoutMs: REQUEST_TIMEOUT_MS },
  });
  const cancel = new AbortController();
  const outcome = root.app.runtime.executor
    .runChatTurn({
      signal: cancel.signal,
      connection: transcriptConnection(connection),
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
    })
    .then(
      (result) => result.reply,
      (error: unknown) => error,
    );
  // A retry would ask for its backoff window before a second request; count any window that is not the idle one.
  void timer
    .next((window) => window.ms !== REQUEST_TIMEOUT_MS, cancel.signal)
    .then((wait) => {
      retryWaits += 1;
      wait.fire();
    })
    .catch(() => undefined);
  const settled = await outcome;
  cancel.abort();
  return { outcome: settled, attempts, retryWaits };
}

test("a 2xx that declares JSON and does not parse refuses the turn on its first attempt as a final failure keeping its status", async () => {
  // The control: a reply that parses is the turn's, through the same map.
  expect(await turnOn({ status: 200, body: VALID, headers: EVENT_STREAM_HEADERS })).toEqual({ outcome: "Answered.", attempts: 1, retryWaits: 0 });
  const refused = await turnOn({ status: 200, body: "<html>bad gateway</html>", headers: JSON_HEADERS });
  expect(refused.outcome).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200 });
  expect(refused).toMatchObject({ attempts: 1, retryWaits: 0 });
});

/** A body that sends `first`, then breaks off as a dropped connection does, with `tear`'s failure. */
function tornBody(first: string, tear: () => Error = () => new TypeError("terminated")): ReadableStream<Uint8Array> {
  let sent = false;
  return new ReadableStream<Uint8Array>({
    pull: (controller): void => {
      if (sent) {
        controller.error(tear());
        return;
      }
      sent = true;
      controller.enqueue(new TextEncoder().encode(first));
    },
  });
}

test("a mapped stream the connection drops after its first event refuses the turn on its first attempt as a final failure keeping its status", async () => {
  const [firstEvent] = VALID.split("\n\n");
  // The control: the same first event, ended by the server, is the turn's answer.
  expect(await turnOn({ status: 200, body: `${firstEvent}\n\ndata: [DONE]\n\n`, headers: EVENT_STREAM_HEADERS })).toMatchObject({
    outcome: "Answered.",
    attempts: 1,
  });
  const torn = await turnOn({ status: 200, body: tornBody(`${firstEvent}\n\n`), headers: EVENT_STREAM_HEADERS });
  expect(torn.outcome).toMatchObject({ retryable: false, apiErrorStatus: 200 });
  expect(torn).toMatchObject({ attempts: 1, retryWaits: 0 });
});

// A tear as undici reports a reset socket: the transport words a retry classifier would read as a network fault.
const RESET = (): TypeError => new TypeError("terminated", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });

// The Fetch row of `docs/law/ai-sdk-surface.md`: the server answered 2xx and may have begun billing the turn, so a stream
// torn before any delta is final like any torn 2xx body, never a transport fault the pre-commit retry resends.
test("a plain stream the connection drops before its first delta refuses the turn on its first attempt as a final failure keeping its status", async () => {
  const plainAnswer = `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "Answered." }, ["finish_reason"]: "stop" }] })}\n\ndata: [DONE]\n\n`;
  // The control: the same route answers a whole stream.
  expect(await turnOn({ status: 200, body: plainAnswer, headers: EVENT_STREAM_HEADERS }, { mapped: false })).toMatchObject({
    outcome: "Answered.",
    attempts: 1,
  });
  const torn = await turnOn({ status: 200, body: tornBody(": warming up\n\n", RESET), headers: EVENT_STREAM_HEADERS }, { mapped: false });
  expect(torn.outcome).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200 });
  expect(torn).toMatchObject({ attempts: 1, retryWaits: 0 });
});
