// @subject packages/inference/src/backends/http/fetch-json.ts
// A plain-fetch failure reads as the SDK path's failure does: the same moderation, context-overflow and credential
// reading, the service's own words, and the vendor's request id on the error. A keyed boundary keeps no raw thrown object
// as the cause.
import { APICallError } from "@ai-sdk/provider";
import { WIRE } from "@orb/contracts/inference";
import type { ProviderError } from "@orb/inference";
import { ownText, ProviderError as ProviderErrorClass } from "@orb/inference";
import { createFrozenClock, errorChainMessages, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { providerErrorFromHttp } from "#inference/backends/http/error-classify.ts";
import { fetchJson } from "#inference/backends/http/fetch-json.ts";
import { resolvedScrubSet } from "#inference/contract/sanitize.ts";

const CLOCK = createFrozenClock();

const SECRET = "sk-test-1234";
const SECRETS = resolvedScrubSet({ credential: { secret: SECRET }, transport: null });
const REQUEST_ID = "req_0123456789";

async function failureOf(reply: () => Response, signal: AbortSignal = new AbortController().signal): Promise<ProviderError> {
  const failure = await fetchJson({
    now: CLOCK.now,
    fetch: () => Promise.resolve(reply()),
    url: "http://models.example.test/v1/rerank",
    method: "POST",
    body: {},
    signal,
    secrets: SECRETS,
    label: ownText`rerank`,
    wire: WIRE.openaiCompat,
  }).catch((error: unknown) => error);
  if (!(failure instanceof ProviderErrorClass)) {
    throw new Error("the call was expected to fail with a ProviderError");
  }
  return failure;
}

test("a failed answer carries the vendor's request id, as the SDK path's failure does", async () => {
  const plain = await failureOf(() => Response.json({ error: { message: "overloaded" } }, { status: 500, headers: { "x-request-id": REQUEST_ID } }));
  expect(plain.requestId).toBe(REQUEST_ID);
  const sdk = providerErrorFromHttp(
    new APICallError({
      message: "Internal Server Error",
      url: "http://models.example.test/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 500,
      responseHeaders: { "request-id": REQUEST_ID },
      responseBody: "{}",
    }),
    ownText`chat`,
    { now: CLOCK.now, secrets: SECRETS, wire: WIRE.openaiCompat },
  );
  expect(sdk.requestId).toBe(REQUEST_ID);
  expect((await failureOf(() => Response.json({}, { status: 500 }))).requestId, "an answer that names no id carries none").toBeUndefined();
});

test("a router's moderation block and a context overflow classify as on the SDK path", async () => {
  const moderated = await failureOf(() => Response.json({ error: { message: "flagged", metadata: { reasons: ["violence"] } } }, { status: 403 }));
  expect(moderated).toMatchObject({ kind: "moderation", retryable: false });
  const overflow = await failureOf(() => Response.json({ error: { message: "This model's maximum context length is 4096 tokens." } }, { status: 400 }));
  expect(overflow).toMatchObject({ kind: "context_overflow", retryable: false });
  expect(await failureOf(() => Response.json({ error: { message: "bad field" } }, { status: 400 })), "a 400 naming neither stays invalid").toMatchObject({
    kind: "invalid",
  });
});

test("a refusal's own words, not the whole JSON body, are the message", async () => {
  const failure = await failureOf(() =>
    Response.json({ error: { message: "the reranker is loading", code: "loading", extra: { padding: "x".repeat(40) } } }, { status: 503 }),
  );
  expect(failure.message).toContain("the reranker is loading");
  expect(failure.message).not.toContain("padding");
});

test("a 2xx reply that is not JSON is final, keeps no raw parse error that quotes the body, and the key is in neither", async () => {
  const failure = await failureOf(() => new Response(SECRET, { status: 200 }));
  // The server accepted the request and may have billed it, so a retry would spend again.
  expect(failure).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200 });
  const chain = errorChainMessages(failure);
  expect(chain.join("\n")).not.toContain(SECRET);
});

// The parser's own error quotes the body's opening characters, a cut of the key that matches no spelling the scrub knows.
test("a 2xx reply that opens with a long key keeps no fragment of it down the chain, only the typed not-JSON refusal", async () => {
  const key = "synthetic-long-connection-key-0123456789";
  const failure = await fetchJson({
    now: CLOCK.now,
    fetch: () => Promise.resolve(new Response(`${key} is not a valid key`, { status: 200 })),
    url: "http://models.example.test/v1/models",
    signal: new AbortController().signal,
    secrets: resolvedScrubSet({ credential: { secret: key }, transport: null }),
    label: ownText`models`,
    wire: WIRE.openaiCompat,
  }).catch((error: unknown) => error);
  if (!(failure instanceof ProviderErrorClass)) {
    throw new Error("the call was expected to fail with a ProviderError");
  }
  expect(failure).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200, message: expect.stringContaining("not JSON") });
  const chain = errorChainMessages(failure);
  expect(nonEmpty(chain).filter((message) => message.includes(key.slice(0, 6)))).toEqual([]);
});

test("a keyed transport failure keeps its error class and system code down the cause chain, and drops the key and every other field", async () => {
  const refused = Object.assign(new Error(`connect ECONNREFUSED for ${SECRET}`), { code: "ECONNREFUSED", responseBody: SECRET });
  const failure = await fetchJson({
    now: CLOCK.now,
    fetch: () => Promise.reject(new TypeError(`fetch failed with ${SECRET}`, { cause: refused })),
    url: "http://models.example.test/v1/models",
    signal: new AbortController().signal,
    secrets: SECRETS,
    label: ownText`models`,
    wire: WIRE.openaiCompat,
  }).catch((error: unknown) => error);
  if (!(failure instanceof ProviderErrorClass)) {
    throw new Error("the call was expected to fail with a ProviderError");
  }
  // The probe reads its verdict off these: a programming error's class ends the chain, a transport refusal carries a code.
  expect(failure.cause).toBeInstanceOf(TypeError);
  const inner = failure.cause instanceof Error ? failure.cause.cause : undefined;
  expect(inner).toBeInstanceOf(Error);
  expect(inner).toHaveProperty("code", "ECONNREFUSED");
  expect(inner).not.toHaveProperty("responseBody");
  const chain = errorChainMessages(failure);
  expect(chain).toHaveLength(3);
  expect(chain.join("\n")).not.toContain(SECRET);
});

test("a 2xx body that never ends is refused as a final server error and its stream is cancelled, not drained", async () => {
  const ChunkChars = 1_048_576;
  const MaxChunks = 128;
  const chunk = new TextEncoder().encode(" ".repeat(ChunkChars));
  const state = { pulled: 0 };
  const endless = new ReadableStream<Uint8Array>({
    pull(controller): void {
      state.pulled += 1;
      controller.enqueue(chunk);
      if (state.pulled >= MaxChunks) {
        controller.close();
      }
    },
  });
  const failure = await failureOf(() => new Response(endless, { headers: { "content-type": "application/json" } }));
  expect(failure).toMatchObject({ kind: "server", retryable: false });
  expect(state.pulled).toBeLessThan(MaxChunks);
});

/** A body that yields `head`, then tears with `tear`, pulling only when read as a socket delivers. */
function tornBody(head: string, tear: unknown): ReadableStream<Uint8Array> {
  let sent = false;
  return new ReadableStream<Uint8Array>(
    {
      pull(controller): void {
        if (sent) {
          controller.error(tear);
          return;
        }
        sent = true;
        controller.enqueue(new TextEncoder().encode(head));
      },
    },
    { highWaterMark: 0 },
  );
}

const RESET = new TypeError("terminated", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
const CLOSED = new TypeError("terminated", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });

// A torn body keeps the status the server answered and reads as that status does: a 2xx is final, because the server
// accepted the request and may have billed it, and the reset kind of the tear never makes it retryable.
test.each([
  { status: 200, tear: RESET, expected: { kind: "unknown", retryable: false } },
  { status: 200, tear: CLOSED, expected: { kind: "unknown", retryable: false } },
  { status: 429, tear: RESET, expected: { kind: "rate_limit", retryable: true } },
  { status: 500, tear: RESET, expected: { kind: "server", retryable: true } },
])("a $status answer whose body tears is the typed failure of that status, keeping it", async ({ status, tear, expected }) => {
  const failure = await failureOf(() => new Response(tornBody('{"data":[', tear), { status, headers: { "content-type": "application/json" } }));
  expect(failure).toMatchObject({ ...expected, apiErrorStatus: status, message: expect.stringContaining("cut off") });
  // The control: the same answer, whole, is no cut-off failure.
  const whole = await fetchJson({
    now: CLOCK.now,
    fetch: () => Promise.resolve(Response.json({ data: [] }, { status })),
    url: "http://models.example.test/v1/rerank",
    signal: new AbortController().signal,
    secrets: SECRETS,
    label: ownText`rerank`,
    wire: WIRE.openaiCompat,
  }).then(
    (result) => result.status,
    (error: unknown) => (error instanceof ProviderErrorClass ? error.message : error),
  );
  expect(String(whole)).not.toContain("cut off");
});

test("a probe whose body tears keeps its status rather than throwing the raw tear", async () => {
  const failure = await fetchJson({
    now: CLOCK.now,
    fetch: () => Promise.resolve(new Response(tornBody('{"id":', RESET), { status: 200 })),
    url: "http://models.example.test/v1/models",
    signal: new AbortController().signal,
    secrets: SECRETS,
    label: ownText`probe`,
    wire: WIRE.openaiCompat,
    answerAnyStatus: true,
  }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ProviderErrorClass);
  expect(failure).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200 });
});
