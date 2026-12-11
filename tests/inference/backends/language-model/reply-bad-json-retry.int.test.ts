// @subject packages/inference/src/backends/openai-compat/response-map.ts
// A reply that declares itself JSON and does not parse is the endpoint's fault, never an empty success: on a connection that
// reads replies through its own response map the turn refuses the first attempt as a retryable server error, waits the
// pre-commit backoff on the root's own scheduler, and takes the next attempt's reply. The guard's own outcomes are read in
// `reply-body-guard.test.ts`.
// The wait is driven with the runtime's timer harness: the root's own timers never fire in a test, and no timeout is raised.
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, observeRuntimeTimers, wireConnection } from "../../roles/runtime.fixtures.ts";

const REQUEST_TIMEOUT_MS = 50;
/** The first backoff on the vendor-neutral 500 ms base at the harness's midpoint jitter. */
const FIRST_BACKOFF_MS = 500;
const JSON_HEADERS = { "content-type": "application/json" };
const MAP = {
  contentPath: "result.text",
  finishReasonPath: "meta.stop",
  promptTokensPath: "tok.in",
  completionTokensPath: "tok.out",
};
const EVENT_STREAM_HEADERS = { "content-type": "text/event-stream" };
const VALID = `data: ${JSON.stringify({ result: { text: "Recovered." }, meta: { stop: "stop" }, tok: { in: 5, out: 2 } })}\n\ndata: [DONE]\n\n`;

interface Attempt {
  readonly status: number;
  readonly body: string;
  readonly headers: Record<string, string>;
}

/** One chat turn whose first attempt answers `first` and whose second answers a valid reply; the retry's wait
 *  is the one window the turn asks for beside each request's idle window. */
async function retriedAfter(first: Attempt): Promise<{ readonly waitMs: number; readonly reply: string; readonly attempts: number }> {
  const timer = observeRuntimeTimers();
  const cancel = new AbortController();
  let attempts = 0;
  using replies = finiteReplies("attempts", [first, { status: 200, body: VALID, headers: EVENT_STREAM_HEADERS }]);
  await using root = await createRuntimeRoot({
    timers: timer.timers,
    providerFetch: () => {
      attempts += 1;
      const answer = replies.take();
      return Promise.resolve(new Response(answer.body, { status: answer.status, headers: answer.headers }));
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "local-model",
    baseUrl: "http://box.local:8000/v1",
    capability: generationCapability(),
    transport: { responseMap: MAP },
    declaredFeatures: { requestTimeoutMs: REQUEST_TIMEOUT_MS },
  });
  const outcome = root.app.runtime.executor.runChatTurn({
    signal: cancel.signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
  });
  try {
    const wait = await Promise.race([
      timer.next((window) => window.ms !== REQUEST_TIMEOUT_MS, cancel.signal),
      outcome.then((): never => {
        throw new Error("the failed attempt settled the turn before it asked for its retry window");
      }),
    ]);
    wait.fire();
    return { waitMs: wait.ms, reply: (await outcome).reply, attempts };
  } finally {
    cancel.abort();
    await outcome.catch(() => undefined);
  }
}

test("a 2xx that declares JSON and does not parse is retried after the backoff, and the next attempt's reply is the turn's", async () => {
  const result = await retriedAfter({ status: 200, body: "<html>bad gateway</html>", headers: JSON_HEADERS });
  expect(result).toEqual({ waitMs: FIRST_BACKOFF_MS, reply: "Recovered.", attempts: 2 });
});
