// @subject packages/inference/src/backends/http/error-classify.ts
// The HTTP overflow classifier reads the refusal's OWN words: a structured type names it outright (llama.cpp's
// `exceed_context_size_error`), and the prose arms read only the body's message fields, never a request echoed back
// under `input`/`prompt`. A 400 that carries neither stays `invalid`.

import { expect, test } from "@orb/testkit/node";
import { providerErrorFromHttp } from "#inference-next/backends/http/error-classify.ts";
import { NO_PROVIDER_SECRETS } from "#inference-next/backends/http/sanitize.ts";
import type { ProviderError } from "#inference-next/contract/errors.ts";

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

/** An undici-shaped failure: the status and the raw upstream body, as a JSON string. */
function undici(statusCode: number, body: unknown): { statusCode: number; body: string } {
  return { statusCode, body: JSON.stringify(body) };
}

/** The Vercel SDK's `APICallError`: the status plus the already-parsed `responseBody`. */
function vercel(statusCode: number, responseBody: unknown): { statusCode: number; responseBody: unknown } {
  return { statusCode, responseBody };
}

function kindOf(error: unknown): ProviderError["kind"] {
  return providerErrorFromHttp(error, "llama.cpp", NO_PROVIDER_SECRETS).kind;
}

test("llama.cpp's structured exceed_context_size_error classifies as a context overflow, string or parsed body", () => {
  expect(kindOf(undici(400, LLAMA_CPP_OVERFLOW))).toBe("context_overflow");
  expect(kindOf(vercel(400, LLAMA_CPP_OVERFLOW))).toBe("context_overflow");
});

test("the vendors' message fields still classify as context overflows", () => {
  expect(kindOf(undici(400, VLLM_OVERFLOW))).toBe("context_overflow");
  expect(kindOf(undici(400, ANTHROPIC_OVERFLOW))).toBe("context_overflow");
});

test("a 400 whose echoed request mentions the context window stays invalid", () => {
  const echoed = {
    error: { type: "invalid_request_error", message: "messages: at least one message is required" },
    input: { messages: [{ role: "user", content: "explain the context window of this model" }] },
  };
  expect(kindOf(undici(400, echoed))).toBe("invalid");
  // A non-JSON body is the refusal's own words and still reads as prose.
  expect(kindOf({ statusCode: 400, body: "prompt is too long for this model" })).toBe("context_overflow");
});
