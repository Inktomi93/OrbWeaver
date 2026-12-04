---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
plan: model-facts
---

# A malformed native response now retries three times, because the error that reaches the retry is a different one

## What

`openai-compat/ollama-native.ts` refuses a malformed native chat response with `kind: "server", retryable: true`. Until error-classify stopped unwrapping it, the SDK's `APICallError("Failed to process successful response")` reached the retry instead, as `unknown` and non-retryable. So the classification fix also changed retry policy: a body the vendor already sent malformed is now attempted three times.

## Why

The message is better and the kind is now the backend's own, which is right. The retry flag came along with it and nobody chose it. A malformed response is not transient, so retrying spends the turn twice more to learn the same thing — and the taxonomy's own rule is that the kind is what the retry decides on.

## Done when

The kind and its retry flag are decided rather than inherited: either the refusal is `invalid` and non-retryable because a malformed body cannot heal, or a comment says why a native-wire body is worth one more attempt. `tests/server/domain/connection/verbs/ollama-wire.int.test.ts` asserts the chosen pair, and the case states which is the control that a TRANSIENT failure (a 5xx, a reset) still retries.

## Evidence

Filled at landing: what ran and where its output is.
