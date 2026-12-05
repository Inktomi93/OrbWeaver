---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
plan: model-facts
---

# Backends send the plan without provider, dialect or model branches

## What

Owner asked "what other shapes are wrong" (deja:46c4a72e-b143-4127-90fd-269d7193fc55). Backend code still decides per-server facts: `isAnthropicModel` in `packages/inference/src/backends/wire/cache-control.ts` sniffs the model family for cache thresholds and the OpenRouter provider pin; `packages/inference/src/backends/openai-compat/body.ts` uses the openrouter dialect in place of cache-format and output-cap features; `packages/inference/src/backends/wire/provider-metadata.ts` switches on provider id; `packages/inference/src/backends/http/response-cache.ts` and `supportsToolInputExamples` in `packages/inference/src/backends/anthropic-messages/model.ts` compare base-URL origins; the embedding bodies in `packages/inference/src/backends/openai-compat/image-embed.ts` and `packages/inference/src/backends/wire/embedding-input.ts` hard-code one server's request and one model's instructions; `packages/inference/src/backends/openai-compat/embed.ts` retries on a `dimensions` error-text match; the llama.cpp and template error regexes in `packages/inference/src/backends/openai-compat/chat.ts` and the vendor rows in `packages/inference/src/backends/http/error-classify.ts` apply to every route; `packages/inference/src/backends/openai-compat/diagnostics.ts` bypasses `keyCheckPath` for OpenRouter; the factory table in `packages/inference/src/backends/openai-compat/model.ts` is a dialect record, not route data; `packages/inference/src/backends/openai-compat/responses.ts` omits `ownServerRefusals`. Move each to a route-entry feature or curated row. The responses and messages body hooks for own-server samplers belong to 4818. The v4 result inventory in this session also found debugging facts dropped outside the opt-in wire capture: request-id response headers (`request-id`, `x-request-id`, `x-openrouter-*`), the `usage.raw` remainder for vendors other than OpenRouter and Google, and finish metadata the closed union has no member for (`serviceTier`).

## Why

`.claude/rules/inference.md` puts capability quirks in curated rows, never in backend code, and `docs/law/ai-sdk-surface.md` makes the factory a route fact; each branch here answers one server's behaviour for every server on the wire.

## Done when

No backend reads a provider id, dialect or model family to decide a body, threshold, metadata reader or error class; each moved fact has a route feature or curated row and a case with a second server on the same wire; the responses runner raises the same own-server refusals as chat-completions; user extras and declared envelope keys pass through on every wire that has a body, with a witness, never filtered against a fixed key list. Provider metadata is one discriminated union keyed by wire (typed known fields per wire plus an opaque raw bag that keeps what is not yet modelled, including the `usage.raw` remainder and `serviceTier`), read by route, so Google, OpenAI, DeepSeek and local servers keep their metadata and the stored reasoning meta has no vendor-named keys; the generation row stores the response's request-id headers by a closed list of header names, without wire capture; owner asked for metadata that works the same across providers and local models. The ESLint rule from 4830 covers `packages/inference/src/backends/` too, red on a planted site.

## Evidence

Filled at landing: what ran and where its output is.
