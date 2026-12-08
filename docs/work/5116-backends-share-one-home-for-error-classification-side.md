---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,0,0
area: inference
plan: model-facts
---

# Backends share one home for error classification, side generation, cache-hit price and request URLs

## What

- `packages/inference/src/backends/google/embed.ts:172`, `google/images.ts:78`, `openai-compat/images.ts:256`, `openai-compat/embed.ts:185`: call one helper beside `providerErrorFromHttp` (`http/error-classify.ts:548`) that passes a `ProviderError` through and classifies the rest with the connection's scrub set.
- `packages/inference/src/backends/anthropic-messages/index.ts:52`, `google/index.ts:43`, `openai-compat/index.ts:107` `sideGen`: the three wrappers repeat one shape. Move what they share into the side-generation funnel (`packages/inference/src/roles/side-gen.ts`), as `.claude/rules/inference.md` requires. Do not add a second side-generation helper in `language-model/` beside the funnel.
- `packages/inference/src/backends/openai-compat/images.ts:36` and `openai-compat/embed.ts:158`: one helper for the response-cache-hit zero price.
- `packages/inference/src/backends/openai-compat/diagnostics.ts:144`, `openai-compat/ollama-native.ts:489`, `language-model/fetch.ts:457` `requestUrlOf`: one request-URL helper.

## Why

Each is a rule several backends apply; a change to the scrub set, the side-generation concurrency or the cache-hit price must reach every copy.

## Done when

`rg` finds one definition each of the classify helper, the side-gen wrapper, the zero-price helper and the URL helper, and no inline copies at the listed sites.

## Evidence

Filled at landing: what ran and where its output is.
