// @subject packages/inference/src/backends/language-model/fetch.ts
// A reply that declares itself JSON is read before the SDK sees it. One that does not parse is the endpoint's fault, a
// retryable server error that keeps the parser's own failure, never an empty success. One that carries the vendor's own error
// object under the connection's error path reaches the SDK as an OpenAI-shaped error, with the vendor's words and code, so
// the SDK's error reading takes it. A reply that does not declare JSON passes through untouched. A failed reply's body reaches
// the SDK cut at the error-body limit, after the connection's credential is scrubbed from the whole of it, so a key that
// straddles the cut leaves neither half behind.
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { NO_PROVIDER_SECRETS, resolvedScrubSet } from "#inference/backends/http/sanitize.ts";
import { ERROR_BODY_LIMIT } from "#inference/backends/http/wire-literals.ts";
import { wrapFetch } from "#inference/backends/language-model/fetch.ts";

const REQUEST_URL = "http://models.example.test/v1/chat/completions";
const JSON_HEADERS = { "content-type": "application/json" };
const MAP = { contentPath: "result.text", errorMessagePath: "problem.words", errorCodePath: "problem.id" };

/** `wrapFetch` on a connection with a response map, over a server that answers with `body`. */
function send(body: string, headers: Record<string, string>): Promise<Response> {
  const provider = wrapFetch({
    fetch: () => Promise.resolve(new Response(body, { status: 200, headers })),
    secrets: NO_PROVIDER_SECRETS,
    label: "body guard",
    responseMap: MAP,
    upstreamEcho: null,
    reasoningKeys: undefined,
  });
  return provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) });
}

test("a declared-JSON 2xx that does not parse is a retryable server error holding the parser's failure", async () => {
  const failure = await send("<html>bad gateway</html>", JSON_HEADERS).then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "server", retryable: true, cause: expect.any(SyntaxError) });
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
async function failedWith(status: number, body: string): Promise<Response> {
  const provider = wrapFetch({
    fetch: () => Promise.resolve(new Response(body, { status, headers: { "content-type": "text/plain" } })),
    secrets: resolvedScrubSet({ credential: { secret: SECRET }, transport: null }),
    label: "body guard",
    responseMap: undefined,
    upstreamEcho: null,
    reasoningKeys: undefined,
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
