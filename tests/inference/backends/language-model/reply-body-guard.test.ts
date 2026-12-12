// @subject packages/inference/src/backends/language-model/fetch.ts
// @subject packages/inference/src/backends/openai-compat/response-map.ts
// A reply that declares itself JSON is read before the SDK sees it. One that does not parse is a final failure that keeps
// its status and none of the parser's quoting error, never an empty success. One that carries the vendor's own error
// object under the connection's error path reaches the SDK as an OpenAI-shaped error, with the vendor's words and code, so
// the SDK's error reading takes it. A declared-JSON reply past the success bound is refused before the SDK reads it, and
// an event stream of any length passes unread. A reply that does not declare JSON passes through untouched. A failed reply's body reaches
// the SDK cut at the error-body limit, after the connection's credential is scrubbed from the whole of it, so a key that
// straddles the cut leaves neither half behind. The reply capture keeps a body that ended on its own whole, and drops the
// half-present key a reply torn down mid-body leaves at its end.

import { REQUEST_ID_HEADERS } from "@orb/contracts/chat";
import type { WireCapture } from "@orb/contracts/debug";
import { wireCaptureSchema } from "@orb/contracts/debug";
import { ownText, ProviderError } from "@orb/inference";
import { secretSafeRedactionMarker, secretScrubReach } from "@orb/kit/secret-redaction";
import { createFrozenClock, errorChainMessages, testModelId, testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { overreadLimit } from "#inference/backends/http/capped-body.ts";
import { ERROR_BODY_LIMIT, EVENT_STREAM, JSON_CONTENT_TYPE, SUCCESS_BODY_LIMIT } from "#inference/backends/http/wire-literals.ts";
import { wrapFetch } from "#inference/backends/language-model/fetch.ts";
import { fromOllamaChat } from "#inference/backends/openai-compat/ollama-native.ts";
import { responseMapTranslation } from "#inference/backends/openai-compat/response-map.ts";
import { NO_PROVIDER_SECRETS, resolvedScrubSet } from "#inference/contract/sanitize.ts";

// The clock a cut rate limit's `retry-after` is read against.
const CLOCK = createFrozenClock();

const REQUEST_URL = "http://models.example.test/v1/chat/completions";
const JSON_HEADERS = { "content-type": "application/json" };
const MAP = { contentPath: "result.text", errorMessagePath: "problem.words", errorCodePath: "problem.id" };

/** `wrapFetch` on a connection with a response map, over a server that answers with `body`. */
function send(body: string, headers: Record<string, string>): Promise<Response> {
  const provider = wrapFetch({
    fetch: () => Promise.resolve(new Response(body, { status: 200, headers })),
    secrets: NO_PROVIDER_SECRETS,
    label: ownText`body guard`,
    now: CLOCK.now,
    upstreamEcho: null,
    translateResponse: responseMapTranslation({ responseMap: MAP, reasoningKeys: undefined, label: ownText`body guard` }),
  });
  return provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) });
}

// The parser's own error quotes the body's opening characters, a cut of a key that matches no spelling the scrub knows.
test("a declared-JSON 2xx that opens with a key is a final failure keeping its status, with no fragment of the key down the chain", async () => {
  const key = "synthetic-long-connection-key-0123456789";
  const failure = await send(`${key} is not a valid key`, JSON_HEADERS).then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200, message: expect.stringContaining("not JSON") });
  expect(errorChainMessages(failure).filter((message) => message.includes(key.slice(0, 6)))).toEqual([]);
});

test("a 2xx carrying the vendor's error object reaches the SDK as an OpenAI-shaped error with the vendor's words and code", async () => {
  const response = await send(JSON.stringify({ problem: { words: "the model is loading", id: "E42" } }), JSON_HEADERS);
  expect(await response.json()).toMatchObject({ error: { message: "the model is loading", code: "E42" } });
});

test("a reply that does not declare JSON is passed through as it came, and a parsed one is reshaped, so the guard is the content type's", async () => {
  const text = await send("not json at all", { "content-type": "text/plain" });
  expect(await text.text()).toBe("not json at all");
  const reshaped = await send(JSON.stringify({ result: { text: "Hello" } }), JSON_HEADERS);
  expect(await reshaped.json()).toMatchObject({ choices: [{ message: { content: "Hello", role: "assistant" } }] });
});

const SECRET = "straddle-secret-7f3a91c2d4e5";

/** `wrapFetch` over a server that fails with `status` and `body`, on a connection holding {@link SECRET}. */
async function failedWith(status: number, body: ConstructorParameters<typeof Response>[0]): Promise<Response> {
  const provider = wrapFetch({
    fetch: () => Promise.resolve(new Response(body, { status, headers: { "content-type": "text/plain" } })),
    secrets: resolvedScrubSet({ credential: { secret: SECRET }, transport: null }),
    label: ownText`body guard`,
    now: CLOCK.now,
    upstreamEcho: null,
  });
  return await provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) });
}

test("a failed reply's body reaches the SDK cut at the error-body limit with its status kept, and a short one is whole", async () => {
  const long = await failedWith(500, "x".repeat(ERROR_BODY_LIMIT * 2));
  expect(long.status).toBe(500);
  expect((await long.text()).length).toBe(ERROR_BODY_LIMIT);

  const short = await failedWith(500, "the model is down");
  expect(await short.text()).toBe("the model is down");
});

test("a credential that straddles the error-body cut is scrubbed before the cut, so neither half of it is handed on", async () => {
  const half = SECRET.length / 2;
  const straddling = `${"x".repeat(ERROR_BODY_LIMIT - half)}${SECRET}${"y".repeat(64)}`;
  const text = await (await failedWith(500, straddling)).text();
  expect(text).not.toContain(SECRET.slice(0, 8));
  expect(text).not.toContain(SECRET.slice(-8));
  // The control: the cut is real, and the text before the key is kept.
  expect(text.startsWith("x".repeat(ERROR_BODY_LIMIT - half - 1))).toBe(true);
});

/** The text of `value` as a JSON string body spells it with every character a `\\u` escape, which a by-value scrub reads only after decoding. */
function escapedJson(value: string): string {
  return Array.from(value, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");
}

test("a credential a JSON body spells as escapes and that straddles the cut is redacted before the cut, whichever reader takes the body", async () => {
  const half = SECRET.length / 2;
  const opening = '{"error":{"message":"';
  const padding = "x".repeat(ERROR_BODY_LIMIT - half - opening.length);
  const body = `${opening}${padding}${escapedJson(SECRET)}${"y".repeat(64)}"}}`;
  const text = await (await failedWith(500, body)).text();
  expect(text).not.toContain(SECRET.slice(0, 8));
  expect(text).not.toContain(SECRET.slice(-8));
  expect(text).not.toContain(escapedJson(SECRET.slice(0, 8)));
  expect(text).not.toContain(escapedJson(SECRET.slice(-8)));
});

// The over-read cuts the last reflected copy of the key, so no literal matches the fragment; scrubbing the earlier copies
// then shortens the text, which would slide that fragment into the shown window.
const FRAGMENT_UNITS = 12;

test.each([
  { spelling: "raw", spell: (value: string): string => value },
  { spelling: "escaped", spell: escapedJson },
])("a $spelling key the over-read cuts stays out of the handed-on body even when the scrub shortens the text ahead of it", async ({ spell }) => {
  const secrets = resolvedScrubSet({ credential: { secret: SECRET }, transport: null });
  const spelled = spell(SECRET);
  const fragment = spell(SECRET.slice(0, FRAGMENT_UNITS));
  const echoes = `${spelled} `.repeat(Math.ceil(secretScrubReach(secrets) / (spelled.length - 1)) + 1);
  const body = `${echoes}${"x".repeat(overreadLimit(secrets) - fragment.length - echoes.length)}${spelled}${"y".repeat(64)}`;
  const text = await (await failedWith(500, body)).text();
  // The control: the scrub did shorten the text below the cap, so the slice reached past the old over-read edge.
  expect(text.length).toBeLessThan(ERROR_BODY_LIMIT);
  expect(text).not.toContain(fragment);
});

type CaptureRow = Parameters<NonNullable<Parameters<typeof wrapFetch>[0]["capture"]>["sink"]>[0];

/** `wrapFetch` with the reply capture on, over a server that answers `response`, on a connection holding {@link SECRET};
 *  `entries` collects the ring rows the send emits. */
function capturing(response: () => Response, entries: CaptureRow[]): ReturnType<typeof wrapFetch> {
  return wrapFetch({
    fetch: () => Promise.resolve(response()),
    secrets: resolvedScrubSet({ credential: { secret: SECRET }, transport: null }),
    label: ownText`wire literal`,
    now: CLOCK.now,
    upstreamEcho: null,
    capture: {
      sink: (row) => entries.push(row),
      chatId: undefined,
      buddyStep: undefined,
      api: "chat-completions",
      wire: "openai-compat",
      providerId: testProviderId("wire-literal"),
      model: testModelId("wire-literal"),
      reply: true,
    },
  });
}

async function capturedReply(entries: readonly CaptureRow[]): Promise<string | undefined> {
  await expect.poll(() => entries.length).toBe(1);
  const entry: WireCapture = wireCaptureSchema.parse({ ...entries[0], at: 1 });
  return entry.responseBody;
}

// The capture's `responseBody` is the literal wire text with the credential masked: a duplicate key, a number past double
// precision and an escaped bidi control all stay as the server sent them.
test.each([
  { status: 500, kind: "failed" },
  { status: 200, kind: "successful" },
])("a $kind whole-JSON reply is captured as the wire spelled it, with only the credential masked", async ({ status }) => {
  const wire = `{\n  "error": {"message": "bad \\u202eevil <b> ${SECRET}", "code": "first", "code": "second", "id": 12345678901234567890, "ratio": 1.50}\n}`;
  const entries: CaptureRow[] = [];
  const provider = capturing(() => new Response(wire, { status, headers: JSON_HEADERS }), entries);
  await (await provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) }).catch(() => null))?.text();
  const secrets = resolvedScrubSet({ credential: { secret: SECRET }, transport: null });
  expect(await capturedReply(entries)).toBe(wire.replaceAll(SECRET, secretSafeRedactionMarker(secrets)));
});

const encoder = new TextEncoder();

/** A reply body that yields `chunks` one read at a time, then ends, or errors with `tear` when one is given. It pulls only
 *  when read, as a socket delivers: a source that pulled ahead would error before the last chunk reached a reader, and an
 *  error discards a stream's unread queue. */
function chunked(chunks: readonly (string | Uint8Array)[], tear?: unknown): ReadableStream<Uint8Array> {
  let next = 0;
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const chunk = chunks[next];
        next += 1;
        if (chunk !== undefined) {
          controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
        } else if (tear === undefined) {
          controller.close();
        } else {
          controller.error(tear);
        }
      },
    },
    { highWaterMark: 0 },
  );
}

// An echoing endpoint torn down mid-reply: the read ends with the key half present, so no whole literal is left for the
// capture's scrub to match, and the fragment is real key material unless the reader drops it.
const ECHO_HEAD = '{"echo":"auth ';
const TORN_KEY_UNITS = 16;

test.each([
  { reason: "a socket reset", tear: new TypeError("terminated") },
  { reason: "an abort", tear: new DOMException("This operation was aborted", "AbortError") },
])("a reply torn down by $reason inside an echoed key is captured without the key's surviving prefix", async ({ tear }) => {
  const entries: CaptureRow[] = [];
  // A stream, which the send hands on unread: a whole-JSON reply is read before the SDK sees it, which would pull ahead.
  const streamed = { "content-type": EVENT_STREAM };
  const provider = capturing(() => new Response(chunked([ECHO_HEAD, SECRET.slice(0, TORN_KEY_UNITS)], tear), { status: 200, headers: streamed }), entries);
  const reply = await provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) });
  // The tap alone pulls the source until its row lands: an error discards a branch's unread queue, so a consumer that read
  // ahead would tear the tap before it reads the key, and the case would pass without reaching the drop.
  // The text ahead of the key is kept, so the drop removed the fragment and nothing else.
  expect(await capturedReply(entries)).toBe(ECHO_HEAD);
  // The SDK's branch sees the same tear the tap does.
  await expect(reply.text()).rejects.toBe(tear);
});

// One read splits a two-byte character, which the reader decodes whole across reads, and the last read is a unit that can
// open the key, which only a body cut short gives up.
test("a reply that ends under the cap across several reads is captured whole, tail included", async () => {
  const split = encoder.encode("é and ended on ");
  const chunks = ["the model answered across reads: caf", split.subarray(0, 1), split.subarray(1), SECRET.slice(0, 1)];
  const entries: CaptureRow[] = [];
  const provider = capturing(() => new Response(chunked(chunks), { status: 200, headers: { "content-type": "text/plain" } }), entries);
  await (await provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) })).text();
  expect(await capturedReply(entries)).toBe(`the model answered across reads: café and ended on ${SECRET.slice(0, 1)}`);
});

// A truncated error body must never reach the SDK's classifier dressed as a complete one, so the send fails as the status
// the server answered, cut off, and never as a bare transport tear that loses it.
test("a failed reply torn down mid-body fails the send as its status rather than handing the SDK a partial error body", async () => {
  const tear = new TypeError("terminated");
  const failure = await failedWith(500, chunked(['{"error":{"message":"', SECRET.slice(0, TORN_KEY_UNITS)], tear)).then(
    () => null,
    (thrown: unknown) => thrown,
  );
  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "server", retryable: true, apiErrorStatus: 500, message: expect.stringContaining("cut off") });
  expect(errorChainMessages(failure).join("\n")).not.toContain(SECRET.slice(0, TORN_KEY_UNITS));
  // The control: the same reads, ended on their own, reach the SDK as the failed reply.
  expect((await failedWith(500, chunked(['{"error":{"message":"', "busy"]))).status).toBe(500);
});

/** `wrapFetch` over a server that answers `status` with `headers` and a body the connection cuts off after one read. */
async function cutAnswer(status: number, headers: Record<string, string>): Promise<unknown> {
  const provider = wrapFetch({
    fetch: () => Promise.resolve(new Response(chunked(['{"error":{"message":"slow'], new TypeError("terminated")), { status, headers })),
    secrets: NO_PROVIDER_SECRETS,
    label: ownText`cut answer`,
    now: CLOCK.now,
    upstreamEcho: null,
  });
  return await provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) }).then(
    () => null,
    (thrown: unknown) => thrown,
  );
}

const RETRY_AFTER_SECONDS = 7;
const MS_PER_SECOND = 1000;

// A cut takes the body, never the headers, so a rate limit's stated reset and the vendor's request id survive it, and a
// retry waits the time the server named rather than the default backoff.
test("a rate limit whose body is cut off keeps the reset its retry-after names and the request id it was sent with", async () => {
  const [requestIdHeader] = REQUEST_ID_HEADERS;
  const failure = await cutAnswer(429, { "retry-after": String(RETRY_AFTER_SECONDS), [requestIdHeader]: "req-cut-1", "content-type": "application/json" });
  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({
    kind: "rate_limit",
    retryable: true,
    apiErrorStatus: 429,
    resetsAt: CLOCK.now() + RETRY_AFTER_SECONDS * MS_PER_SECOND,
    requestId: "req-cut-1",
    message: expect.stringContaining("cut off"),
  });
  // A server error the vendor says not to retry keeps that refusal through the cut; the same cut without it retries.
  expect(await cutAnswer(503, { "x-should-retry": "false" })).toMatchObject({ kind: "server", retryable: false, apiErrorStatus: 503 });
  expect(await cutAnswer(503, {})).toMatchObject({ kind: "server", retryable: true, apiErrorStatus: 503 });
});

const sendJson = (body: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<Response> =>
  wrapFetch({
    fetch: () => Promise.resolve(new Response(body, { status: 200, headers: JSON_HEADERS })),
    secrets: NO_PROVIDER_SECRETS,
    label: ownText`torn success`,
    now: CLOCK.now,
    upstreamEcho: null,
  })(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }), ...(signal === undefined ? {} : { signal }) });

// The server answered 2xx and may have billed the work, so a reply cut off mid-body keeps its status and is never retried,
// as a 2xx the SDK fails to read classifies; the reset kind of the tear does not change that.
test.each([
  { tear: "a reset socket", error: new TypeError("terminated", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) }) },
  { tear: "a closed socket", error: new TypeError("terminated", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) }) },
  { tear: "a stream error", error: new Error("stream broke") },
])("a declared-JSON success cut off by $tear is a final failure that keeps its status and says the reply was cut off", async ({ error }) => {
  const failure = await sendJson(chunked(['{"data":[', "0.5"], error)).then(
    () => null,
    (thrown: unknown) => thrown,
  );
  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200, message: expect.stringContaining("cut off") });
  // The control: the same reads, ended on their own, reach the SDK whole.
  expect(await (await sendJson(chunked(['{"data":[', "0.5]}"]))).json()).toStrictEqual({ data: [0.5] });
});

// Each reply translator reads a body only through the reading door `wrapFetch` hands it, so a translated route keeps the
// same reading: the row's response map and Ollama's native reply alike.
const TRANSLATORS = {
  "a response map": responseMapTranslation({ responseMap: MAP, reasoningKeys: undefined, label: ownText`torn map` }),
  "the Ollama native reply": (res, readBody): Promise<Response> => fromOllamaChat(res, readBody, ownText`torn ollama`),
} as const satisfies Readonly<Record<string, Parameters<typeof wrapFetch>[0]["translateResponse"]>>;

test.for(Object.entries(TRANSLATORS))(
  "a declared-JSON success that %s translates and that is cut off is a final failure that keeps its status",
  async ([, translateResponse]) => {
    const sendTranslated = (body: ReadableStream<Uint8Array>): Promise<Response> =>
      wrapFetch({
        fetch: () => Promise.resolve(new Response(body, { status: 200, headers: JSON_HEADERS })),
        secrets: NO_PROVIDER_SECRETS,
        label: ownText`torn translated`,
        now: CLOCK.now,
        upstreamEcho: null,
        translateResponse,
      })(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) });
    const reset = new TypeError("terminated", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
    const failure = await sendTranslated(chunked(['{"message":{"role":"assistant",'], reset)).then(
      () => null,
      (thrown: unknown) => thrown,
    );
    expect(failure).toBeInstanceOf(ProviderError);
    expect(failure).toMatchObject({ kind: "unknown", retryable: false, apiErrorStatus: 200, message: expect.stringContaining("cut off") });
    // The control: the same reads, ended on their own, reach the SDK translated.
    expect((await sendTranslated(chunked(['{"message":{"role":"assistant",', '"content":"hi"},"done":true}']))).status).toBe(200);
  },
);

test("a declared-JSON success cut off because the send's own signal aborted stays that abort", async () => {
  const controller = new AbortController();
  const abort = new DOMException("This operation was aborted", "AbortError");
  controller.abort(abort);
  await expect(sendJson(chunked(['{"data":['], abort), controller.signal)).rejects.toBe(abort);
});

const BODY_CHUNK_CHARS = 1_048_576;
// Twice the success bound: a reader that drains the body pulls every chunk.
const OVERSIZED_CHUNKS = (2 * SUCCESS_BODY_LIMIT) / BODY_CHUNK_CHARS;

/** A reply source past the success bound that counts the reads it served; nothing is read before a consumer asks. */
function oversizedSource(): { readonly body: ReadableStream<Uint8Array>; readonly pulled: () => number } {
  const chunk = encoder.encode(" ".repeat(BODY_CHUNK_CHARS));
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller): void {
        pulled += 1;
        controller.enqueue(chunk);
        if (pulled >= OVERSIZED_CHUNKS) {
          controller.close();
        }
      },
    },
    { highWaterMark: 0 },
  );
  return { body, pulled: () => pulled };
}

function oversizedSend(contentType: string): { readonly sent: Promise<Response>; readonly pulled: () => number } {
  const source = oversizedSource();
  const provider = wrapFetch({
    fetch: () => Promise.resolve(new Response(source.body, { status: 200, headers: { "content-type": contentType } })),
    secrets: NO_PROVIDER_SECRETS,
    label: ownText`success bound`,
    now: CLOCK.now,
    upstreamEcho: null,
  });
  return { sent: provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) }), pulled: source.pulled };
}

test("a declared-JSON success body past the success bound is refused as a final server error before the SDK reads it, its source cancelled", async () => {
  const json = oversizedSend(JSON_CONTENT_TYPE);
  const failure = await json.sent.then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "server", retryable: false });
  expect(json.pulled()).toBeLessThan(OVERSIZED_CHUNKS);
});

test("an event stream as long passes to the SDK unread, so its frames still arrive one by one", async () => {
  const stream = oversizedSend(EVENT_STREAM);
  const response = await stream.sent;
  expect(response.headers.get("content-type")).toBe(EVENT_STREAM);
  expect(stream.pulled()).toBe(0);
  await response.body?.cancel();
});

// The capture is a display copy: a body longer than the cap is kept to exactly the cap, and the over-read that guards the
// scrub never shows.
test("a successful reply longer than the error-body limit is captured at exactly the limit", async () => {
  const entries: CaptureRow[] = [];
  const provider = capturing(() => new Response("x".repeat(ERROR_BODY_LIMIT * 2), { status: 200, headers: { "content-type": "text/plain" } }), entries);
  await (await provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) })).text();
  expect(await capturedReply(entries)).toBe("x".repeat(ERROR_BODY_LIMIT));
});
