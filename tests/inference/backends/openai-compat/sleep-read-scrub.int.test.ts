// @subject packages/inference/src/backends/openai-compat/index.ts
// A task on a row with a sleep pair first asks the server whether it sleeps, and that read carries the connection's key,
// so the backend hands the prober the connection's own scrub set. The engine answers the read with a 401 whose body
// echoes the key back, and the task is cancelled as that refusal is worded: the cancelled wake keeps the refusal as its
// cause, and no message down the chain may spell the key.
import { declaredCapabilitySchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const ENGINE_ROOT = "http://box.local";
const ASLEEP_PATH = "/is_sleeping";
const WAKE_PATH = "/wake_up";

// Every message down an error's cause chain.
function chainMessages(error: unknown): string[] {
  const messages: string[] = [];
  for (let link = error; link instanceof Error; link = link.cause) {
    messages.push(link.message);
  }
  return messages;
}

/** A 401 that echoes the key, whose headers, read once the whole body is read, cancel `task`: the door words its refusal
 *  from the body and then reads the headers, so the cancel lands on the worded refusal and not on the read. */
function echoingRefusal(task: AbortController): Response {
  let bodyRead = false;
  const body = new TextEncoder().encode(JSON.stringify({ error: { message: `invalid api key ${RUNTIME_KEY}` } }));
  const stream = new ReadableStream<Uint8Array>({
    start(controller): void {
      controller.enqueue(body);
    },
    pull(controller): void {
      controller.close();
      bodyRead = true;
    },
  });
  const reply = new Response(stream, { status: HTTP_STATUS.unauthorized });
  const { headers } = reply;
  Object.defineProperty(reply, "headers", {
    get(): Headers {
      if (bodyRead) {
        task.abort();
      }
      return headers;
    },
  });
  return reply;
}

test("a sleep read whose 401 echoes the key back leaves no copy of the key down the cancelled task's cause chain", async () => {
  const task = new AbortController();
  const requested: string[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: (input, init): Promise<Response> => {
      const { pathname } = new URL(new Request(input, init).url);
      requested.push(pathname);
      return Promise.resolve(echoingRefusal(task));
    },
  });
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: VLLM_PROVIDER_ID,
    model: "vendor/reranker",
    baseUrl: ENGINE_ROOT,
    key: RUNTIME_KEY,
    declared: declaredCapabilitySchema.parse({
      kind: "rerank",
      rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false },
      server: { detectServer: false, sleep: { isSleepingPath: ASLEEP_PATH, wakePath: WAKE_PATH } },
    }),
  });

  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.rerank({ signal: task.signal, connection, query: "control", documents: [{ id: "document", text: "control" }] }),
  );

  expect(requested).toEqual([ASLEEP_PATH]);
  const messages = chainMessages(error);
  // The positive control: the chain holds the sleep read's own refusal, so the scrub is judged on the text that echoed.
  expect(messages.some((message) => message.includes(`HTTP ${HTTP_STATUS.unauthorized}`))).toBe(true);
  expect(messages.filter((message) => message.includes(RUNTIME_KEY))).toEqual([]);
});
