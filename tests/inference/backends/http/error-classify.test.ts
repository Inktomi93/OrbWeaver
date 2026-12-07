// @subject packages/inference/src/backends/http/error-classify.ts
// The HTTP overflow classifier reads the refusal's OWN words: a structured type names it outright (llama.cpp's
// `exceed_context_size_error`), and the prose arms read only the body's message fields, never a request echoed back
// under `input`/`prompt`. A 400 that carries neither stays `invalid`.

import { APICallError, JSONParseError, TypeValidationError } from "@ai-sdk/provider";
import type { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { assertSdkMessageRead } from "#inference/backends/agent-sdk/wire-read.ts";
import { judgesTheKey, providerErrorFromHttp } from "#inference/backends/http/error-classify.ts";
import { NO_PROVIDER_SECRETS } from "#inference/backends/http/sanitize.ts";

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
const ENDPOINT_ANSWER = { secrets: NO_PROVIDER_SECRETS, wire: "openai-compat" } as const;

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
  return providerErrorFromHttp(error, "llama.cpp", ENDPOINT_ANSWER).kind;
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
  const foreign = providerErrorFromHttp(new ForeignStatusError("socket hang up"), "fixture", ENDPOINT_ANSWER);
  expect({ kind: foreign.kind, status: foreign.apiErrorStatus }).toEqual({ kind: "unknown", status: undefined });
  // Positive control: the same status on the SDK's own failure is a rate limit.
  const sdk = providerErrorFromHttp(refused(429, { error: "slow down" }), "fixture", ENDPOINT_ANSWER);
  expect({ kind: sdk.kind, status: sdk.apiErrorStatus }).toEqual({ kind: "rate_limit", status: 429 });
});

/** OpenRouter's moderation refusal: a 403 whose `error.metadata.reasons` names what the guardrail flagged. */
const OPENROUTER_MODERATION = {
  error: {
    code: 403,
    message: 'openai/gpt-5 requires moderation on OpenRouter. Your input was flagged for "violence".',
    metadata: { reasons: ["violence"], ["flagged_input"]: "a duel at dawn", ["provider_name"]: "OpenAI", ["model_slug"]: "openai/gpt-5" },
  },
};
/** A plain credential 403: no moderation reasons, so the status is a verdict on the key. */
const CREDENTIAL_FORBIDDEN = { error: { code: 403, message: "Key is disabled" } };

test("a 403 whose body names moderation reasons stays a moderation refusal and strikes no key, and a plain 403 strikes", () => {
  const moderated = providerErrorFromHttp(refused(403, OPENROUTER_MODERATION), "openrouter", ENDPOINT_ANSWER);
  expect({ kind: moderated.kind, strikes: judgesTheKey(moderated, false) }).toEqual({ kind: "moderation", strikes: false });
  // Positive control: the same status without reasons is a credential refusal, which the key check and a turn strike.
  const credential = providerErrorFromHttp(refused(403, CREDENTIAL_FORBIDDEN), "openrouter", ENDPOINT_ANSWER);
  expect({ kind: credential.kind, strikes: judgesTheKey(credential, false) }).toEqual({ kind: "auth_failed", strikes: true });
  // An empty reasons list flags nothing.
  const empty = { error: { ...OPENROUTER_MODERATION.error, metadata: { ...OPENROUTER_MODERATION.error.metadata, reasons: [] } } };
  expect(kindOf(refused(403, empty))).toBe("auth_failed");
});

// A body that does not parse or validate is malformed whatever its bytes say: the SDK quotes the provider reply in its
// message, so a refusal reading "upstream timeout" must not be retried as a transient fault. The class decides.
test("a malformed provider body is non-retryable whatever its text says", () => {
  const parse = providerErrorFromHttp(new JSONParseError({ text: '{"message":"upstream timeout"}', cause: new Error("bad json") }), "fixture", ENDPOINT_ANSWER);
  expect({ kind: parse.kind, retryable: parse.retryable }).toEqual({ kind: "invalid", retryable: false });
  const validation = providerErrorFromHttp(
    new TypeValidationError({ value: { message: "connection reset" }, cause: new Error("schema") }),
    "fixture",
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
