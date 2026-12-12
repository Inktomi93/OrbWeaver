// The ONE decoder for an OpenAI-dialect embeddings payload (`number[]` for `encoding_format:"float"`, or a base64
// string) into the `Float32Array` the vector store consumes.
//
// A base64 body whose byte length is not a multiple of 4 would make `new Float32Array(buf)` throw a raw host
// `RangeError`: unclassified, with no `kind` or `retryable`, and invisible to every consumer that branches on
// `ProviderError`. It refuses as `ProviderError{kind:"invalid", retryable:false}` naming expected and actual.
// Non-retryable: the disagreement is deterministic, so a retry re-buys the identical refusal with the caller's
// money (see the `invalid` member's own doc in `packages/inference/src/contract/errors.ts`).
// The vector's width is not checked here; `fitToDim` in `embedding-input.ts` compares it with the connection's.

import type { ScrubbedText, WireEmbedding } from "#contract";
import { ownText, ProviderError } from "#contract";
import { BASE64 } from "#src/contract/wire-vocabulary.ts";

const BYTES_PER_FLOAT32 = 4;

function invalid(message: ScrubbedText): ProviderError {
  return new ProviderError({ kind: "invalid", retryable: false, message });
}

/**
 * Decode ONE wire embedding into a `Float32Array`, refusing a misaligned payload. Any self-consistent width is
 * admitted.
 *
 * `prefix` is the caller's operator-facing coordinates (`openrouter embed (model)`), so a refusal says which
 * role and model produced the payload without this module knowing either.
 */
export function decodeEmbeddingVector(embedding: WireEmbedding, prefix: ScrubbedText): Float32Array<ArrayBuffer> {
  return typeof embedding === "string" ? fromBase64(embedding, prefix) : new Float32Array(embedding);
}

// Base64 → an exactly-sized, 4-byte-aligned copy. The copy is NOT optional: `Buffer.from` returns a view
// into a POOLED ArrayBuffer at an arbitrary `byteOffset`, and a direct float32 view of a misaligned offset
// would RangeError even for a well-formed payload. The length check is the separate, wire-level fact.
function fromBase64(embedding: string, prefix: ScrubbedText): Float32Array<ArrayBuffer> {
  const bytes = Buffer.from(embedding, BASE64);
  if (bytes.byteLength % BYTES_PER_FLOAT32 !== 0) {
    throw invalid(ownText`${prefix}: base64 embedding is not a whole number of float32s — ${bytes.byteLength} bytes is not a multiple of ${BYTES_PER_FLOAT32}`);
  }
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return new Float32Array(copy);
}
