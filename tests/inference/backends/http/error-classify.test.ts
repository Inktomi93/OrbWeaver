// @subject packages/inference/src/backends/http/error-classify.ts
// The HTTP overflow classifier reads the refusal's OWN words: a structured type names it outright (llama.cpp's
// `exceed_context_size_error`), and the prose arms read only the body's message fields, never a request echoed back
// under `input`/`prompt`. A 400 that carries neither stays `invalid`.

import { APICallError, JSONParseError, TypeValidationError } from "@ai-sdk/provider";
import { WIRE } from "@orb/contracts/inference";
import type { ProviderError } from "@orb/inference";
import { ownText } from "@orb/inference";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { errors } from "undici";
import { assertSdkMessageRead } from "#inference/backends/agent-sdk/wire-read.ts";
import { classifyHttpAnswer, judgesTheKey, providerErrorFromHttp } from "#inference/backends/http/error-classify.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";

/** llama.cpp's recorded refusal, served by llama-server 2026-02-21 (ggml-org/llama.cpp issue 19774; commits
 *  d08f91a and 8c1c4ea): HTTP 400 with the structured `type` first. `n_prompt_tokens`/`n_ctx` are its own fields. */
const LLAMA_CPP_OVERFLOW = {
  error: {
    code: 400,
    message: "request (4390 tokens) exceeds the available context size (4096 tokens), try increasing it",
    type: "exceed_context_size_error",
    ["n_prompt_tokens"]: 4390,
    ["n_ctx"]: 4096,
  },
};

/** vLLM's refusal states its words at the top level, with no `error` envelope. */
const VLLM_OVERFLOW = {
  object: "error",
  message: "This model's maximum context length is 4096 tokens. However, you requested 4390 tokens.",
  type: "BadRequestError",
  code: 400,
};

/** Anthropic's refusal: the prose a reader sees lives under `error.message`. */
const ANTHROPIC_OVERFLOW = { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 211111 tokens > 200000 maximum" } };

const ENDPOINT = "http://127.0.0.1:8080/v1/chat/completions";
/** A keyless llama.cpp server answers on the openai-compatible wire. */
const ENDPOINT_ANSWER = { secrets: NO_PROVIDER_SECRETS, wire: "openai-compat", now: createFrozenClock().now } as const;

/** The failure every SDK model throws for an HTTP error: the status and the raw upstream body. */
function refused(statusCode: number, body: unknown): APICallError {
  const responseBody = typeof body === "string" ? body : JSON.stringify(body);
  return new APICallError({ message: "Bad Request", url: ENDPOINT, requestBodyValues: {}, statusCode, responseBody });
}

/** An error from outside the SDK that happens to carry a `statusCode` field, as a Node HTTP library's does. */
class ForeignStatusError extends Error {
  readonly statusCode = 429;
  readonly body = JSON.stringify(LLAMA_CPP_OVERFLOW);
}

function kindOf(error: unknown): ProviderError["kind"] {
  return providerErrorFromHttp(error, ownText`llama.cpp`, ENDPOINT_ANSWER).kind;
}

test("llama.cpp's structured exceed_context_size_error classifies as a context overflow", () => {
  expect(kindOf(refused(400, LLAMA_CPP_OVERFLOW))).toBe("context_overflow");
});

test("the vendors' message fields still classify as context overflows", () => {
  expect(kindOf(refused(400, VLLM_OVERFLOW))).toBe("context_overflow");
  expect(kindOf(refused(400, ANTHROPIC_OVERFLOW))).toBe("context_overflow");
});

test("a 400 whose echoed request mentions the context window stays invalid", () => {
  const echoed = {
    error: { type: "invalid_request_error", message: "messages: at least one message is required" },
    input: { messages: [{ role: "user", content: "explain the context window of this model" }] },
  };
  expect(kindOf(refused(400, echoed))).toBe("invalid");
  // A non-JSON body is the refusal's own words and still reads as prose.
  expect(kindOf(refused(400, "prompt is too long for this model"))).toBe("context_overflow");
});

test("a status field on an error the SDK did not throw is not a provider's status", () => {
  const foreign = providerErrorFromHttp(new ForeignStatusError("socket hang up"), ownText`fixture`, ENDPOINT_ANSWER);
  expect({ kind: foreign.kind, status: foreign.apiErrorStatus }).toEqual({ kind: "unknown", status: undefined });
  // Positive control: the same status on the SDK's own failure is a rate limit.
  const sdk = providerErrorFromHttp(refused(429, { error: "slow down" }), ownText`fixture`, ENDPOINT_ANSWER);
  expect({ kind: sdk.kind, status: sdk.apiErrorStatus }).toEqual({ kind: "rate_limit", status: 429 });
});

/** OpenRouter's moderation refusal: a 403 whose `error.metadata.reasons` names what the guardrail flagged. */
const OPENROUTER_MODERATION = {
  error: {
    code: 403,
    message: 'openai/gpt-6-luna requires moderation on OpenRouter. Your input was flagged for "violence".',
    metadata: { reasons: ["violence"], ["flagged_input"]: "a duel at dawn", ["provider_name"]: "OpenAI", ["model_slug"]: "openai/gpt-6-luna" },
  },
};
/** A plain credential 403: no moderation reasons, so the status is a verdict on the key. */
const CREDENTIAL_FORBIDDEN = { error: { code: 403, message: "Key is disabled" } };

test("a 403 whose body names moderation reasons stays a moderation refusal and strikes no key, and a plain 403 strikes", () => {
  const moderated = providerErrorFromHttp(refused(403, OPENROUTER_MODERATION), ownText`openrouter`, ENDPOINT_ANSWER);
  expect({ kind: moderated.kind, strikes: judgesTheKey(moderated, false) }).toEqual({ kind: "moderation", strikes: false });
  // Positive control: the same status without reasons is a credential refusal, which the key check and a turn strike.
  const credential = providerErrorFromHttp(refused(403, CREDENTIAL_FORBIDDEN), ownText`openrouter`, ENDPOINT_ANSWER);
  expect({ kind: credential.kind, strikes: judgesTheKey(credential, false) }).toEqual({ kind: "auth_failed", strikes: true });
  // An empty reasons list flags nothing.
  const empty = { error: { ...OPENROUTER_MODERATION.error, metadata: { ...OPENROUTER_MODERATION.error.metadata, reasons: [] } } };
  expect(kindOf(refused(403, empty))).toBe("auth_failed");
});

// A body that does not parse or validate is malformed whatever its bytes say: the SDK quotes the provider reply in its
// message, so a refusal reading "upstream timeout" must not be retried as a transient fault. The class decides.
test("a malformed provider body is non-retryable whatever its text says", () => {
  const parse = providerErrorFromHttp(
    new JSONParseError({ text: '{"message":"upstream timeout"}', cause: new Error("bad json") }),
    ownText`fixture`,
    ENDPOINT_ANSWER,
  );
  expect({ kind: parse.kind, retryable: parse.retryable }).toEqual({ kind: "invalid", retryable: false });
  const validation = providerErrorFromHttp(
    new TypeValidationError({ value: { message: "connection reset" }, cause: new Error("schema") }),
    ownText`fixture`,
    ENDPOINT_ANSWER,
  );
  expect({ kind: validation.kind, retryable: validation.retryable }).toEqual({ kind: "invalid", retryable: false });
});

test("the agent-sdk malformed-fields refusal is non-retryable and names the malformed message fields", () => {
  let held: unknown;
  try {
    assertSdkMessageRead({ type: "assistant", message: { content: "upstream timeout" } });
  } catch (error) {
    held = error;
  }
  // A malformed message is the caller's bytes, not a transient upstream fault: retrying re-sends it unchanged.
  expect(held).toMatchObject({ kind: "invalid", retryable: false, message: expect.stringContaining("malformed external message fields") });
});

/** The status table: each documented status reads as its kind, and only a transient one is retried. */
const STATUS_TABLE = [
  { status: 401, kind: "auth_failed", retryable: false },
  { status: 403, kind: "auth_failed", retryable: false },
  { status: 402, kind: "billing", retryable: false },
  { status: 404, kind: "model_unavailable", retryable: false },
  { status: 429, kind: "rate_limit", retryable: true },
  { status: 400, kind: "invalid", retryable: false },
  { status: 413, kind: "invalid", retryable: false },
  { status: 422, kind: "invalid", retryable: false },
  // A permanent jurisdiction block, so the user reads "this request can't be served" and nothing retries it.
  { status: 451, kind: "invalid", retryable: false },
  { status: 408, kind: "server", retryable: true },
  { status: 500, kind: "server", retryable: true },
  { status: 503, kind: "server", retryable: true },
  { status: 599, kind: "server", retryable: true },
  // An undocumented status is never read as transient.
  { status: 409, kind: "unknown", retryable: false },
  { status: 418, kind: "unknown", retryable: false },
] as const satisfies readonly { status: number; kind: ProviderError["kind"]; retryable: boolean }[];

test.for(STATUS_TABLE)("a $status answer reads as $kind and retries: $retryable", ({ status, kind, retryable }) => {
  const failure = providerErrorFromHttp(refused(status, ""), ownText`fixture`, ENDPOINT_ANSWER);
  expect({ kind: failure.kind, retryable: failure.retryable, status: failure.apiErrorStatus }).toEqual({ kind, retryable, status });
});

test("a 503 the vendor says not to retry is not retried, and the same answer without the header is", () => {
  const withHeader = new APICallError({
    message: "Service Unavailable",
    url: ENDPOINT,
    requestBodyValues: {},
    statusCode: 503,
    responseBody: "",
    responseHeaders: { ["x-should-retry"]: "false" },
  });
  expect(providerErrorFromHttp(withHeader, ownText`fixture`, ENDPOINT_ANSWER)).toMatchObject({ kind: "server", retryable: false });
  expect(providerErrorFromHttp(refused(503, ""), ownText`fixture`, ENDPOINT_ANSWER)).toMatchObject({ kind: "server", retryable: true });
});

test("the vendor's retry refusal is read in any spelling of its header name and of its value, and a retry it allows changes nothing", () => {
  for (const headers of [{ ["X-Should-Retry"]: "false" }, { ["x-should-retry"]: " False " }]) {
    expect(classifyHttpAnswer(503, "", WIRE.openaiCompat, headers)).toEqual({ kind: "server", retryable: false });
  }
  // A vendor that says retry is not read: only a refusal is, and a status that never retried has nothing to clear.
  expect(classifyHttpAnswer(503, "", WIRE.openaiCompat, { ["x-should-retry"]: "true" })).toEqual({ kind: "server", retryable: true });
  expect(classifyHttpAnswer(400, "", WIRE.openaiCompat, { ["x-should-retry"]: "false" })).toEqual({ kind: "invalid", retryable: false });
});

/** What a fetch raises when the endpoint cannot be reached: undici wraps the system error in `TypeError: fetch failed`. */
function unreachable(code: string): TypeError {
  return new TypeError("fetch failed", { cause: Object.assign(new Error("connect failed"), { code }) });
}

/** The unreachable table: a name that does not resolve or a network with no route stays down on a retry; a refused or
 *  dropped connection, or a lookup that timed out, may not. */
const UNREACHABLE_TABLE = [
  { code: "ENOTFOUND", retryable: false },
  { code: "EHOSTUNREACH", retryable: false },
  { code: "ENETUNREACH", retryable: false },
  { code: "EAI_FAIL", retryable: false },
  { code: "EAI_AGAIN", retryable: true },
  { code: "ECONNREFUSED", retryable: true },
  { code: "ECONNRESET", retryable: true },
  { code: "ETIMEDOUT", retryable: true },
] as const;

test.for(UNREACHABLE_TABLE)("an endpoint that fails with $code is a server fault and retries: $retryable", ({ code, retryable }) => {
  const failure = providerErrorFromHttp(unreachable(code), ownText`fixture`, ENDPOINT_ANSWER);
  expect({ kind: failure.kind, retryable: failure.retryable, status: failure.apiErrorStatus }).toEqual({ kind: "server", retryable, status: undefined });
});

// A thrown value's `cause` is any value, so a chain can loop back on itself; every read down it must still end.
test("a failure whose cause chain loops back on itself is read once around the loop and returns", () => {
  // No link names a code or a transport word, so every reader walks the whole loop before it gives up.
  const gaveUp = new Error("upstream gave up");
  const fetchFailed = new TypeError("fetch failed", { cause: gaveUp });
  Object.assign(gaveUp, { cause: fetchFailed });
  expect(providerErrorFromHttp(fetchFailed, ownText`fixture`, ENDPOINT_ANSWER)).toMatchObject({ kind: "unknown", retryable: false });

  // The control: the same loop with a refused connection on it reads as that outage.
  const connectionRefused = Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
  const refusedFetch = new TypeError("fetch failed", { cause: connectionRefused });
  Object.assign(connectionRefused, { cause: refusedFetch });
  expect(providerErrorFromHttp(refusedFetch, ownText`fixture`, ENDPOINT_ANSWER)).toMatchObject({ kind: "server", retryable: true });
});

test("a system error code the table does not name stays unknown, transport words read as transient, and an abort is never retried whatever its message says", () => {
  // An unnamed code on a plain error is not an outage, so a bug in our own code is never re-billed as one.
  const other = new TypeError("fetch failed", { cause: Object.assign(new Error("denied"), { code: "EACCES" }) });
  expect(providerErrorFromHttp(other, ownText`fixture`, ENDPOINT_ANSWER)).toMatchObject({ kind: "unknown", retryable: false });
  expect(providerErrorFromHttp(new Error("network is down"), ownText`fixture`, ENDPOINT_ANSWER)).toMatchObject({ kind: "server", retryable: true });
  expect(providerErrorFromHttp(new Error("The server is overloaded"), ownText`fixture`, ENDPOINT_ANSWER)).toMatchObject({ kind: "server", retryable: true });
  // An abort whose message names a connection is still a cancel: the class decides first.
  const aborted = new DOMException("connection closed by the caller", "AbortError");
  expect(providerErrorFromHttp(aborted, ownText`fixture`, ENDPOINT_ANSWER)).toMatchObject({ kind: "aborted", retryable: false });
});

const STOPPED = "stopped";

/** The transport classes a fetch raises with no HTTP status, each in the shape it arrives in: a platform abort or timeout
 *  as the rejection itself, an undici fault as the `cause` of fetch's `TypeError` or of the AI SDK's status-less
 *  `APICallError`. Each row's impostor carries the class's name and nothing else. */
const TRANSPORT_TABLE = [
  { transport: "AbortError", raised: (): Error => new DOMException(STOPPED, "AbortError"), kind: "aborted", retryable: false },
  { transport: "TimeoutError", raised: (): Error => new DOMException(STOPPED, "TimeoutError"), kind: "server", retryable: true },
  {
    transport: "ConnectTimeoutError",
    raised: (): Error => new TypeError("fetch failed", { cause: new errors.ConnectTimeoutError() }),
    kind: "server",
    retryable: true,
  },
  {
    transport: "HeadersTimeoutError",
    raised: (): Error => new TypeError("fetch failed", { cause: new errors.HeadersTimeoutError() }),
    kind: "server",
    retryable: true,
  },
  {
    transport: "BodyTimeoutError",
    raised: (): Error => new TypeError("terminated", { cause: new errors.BodyTimeoutError() }),
    kind: "server",
    retryable: true,
  },
  {
    transport: "SocketError",
    raised: (): Error =>
      new APICallError({
        message: "Cannot connect to API: other side closed",
        url: ENDPOINT,
        requestBodyValues: {},
        cause: new errors.SocketError("other side closed"),
        isRetryable: true,
      }),
    kind: "server",
    retryable: true,
  },
] as const;

test.for(TRANSPORT_TABLE)("a $transport is read by its class, and an error that only carries its name is not one", ({ transport, raised, kind, retryable }) => {
  const read = providerErrorFromHttp(raised(), ownText`fixture`, ENDPOINT_ANSWER);
  expect({ kind: read.kind, retryable: read.retryable, status: read.apiErrorStatus }).toEqual({ kind, retryable, status: undefined });
  const impostor = providerErrorFromHttp(Object.assign(new Error(STOPPED), { name: transport }), ownText`fixture`, ENDPOINT_ANSWER);
  expect({ kind: impostor.kind, retryable: impostor.retryable }).toEqual({ kind: "unknown", retryable: false });
});
