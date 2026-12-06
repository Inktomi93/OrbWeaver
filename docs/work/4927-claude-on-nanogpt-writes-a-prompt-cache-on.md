---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: A
scores: 3,2,2,1,1
area: inference
plan: model-facts
---

# Claude on NanoGPT writes a prompt cache on pay-as-you-go connections

## What

Add a NanoGPT Claude cache row with `promptCacheFormat: "cache-control"` (`packages/inference/src/capability/sources/curated/anthropic.ts:74-109` has none) so Claude turns carry `cache_control` markers. Owner ruling: send the markers on pay-as-you-go connections only, and subscription connections stay uncached, because explicit cache controls on Chat Completions switch that request to pay-as-you-go billing. The connection has no billing-mode field today (`packages/contracts/src/inference/builtin-providers.ts:176-209`); the lane chooses how a connection states it, either a setting or a read of `GET /api/subscription/v1/usage`, and records the choice. A connection that does not state pay-as-you-go sends no markers.

## Why

Live on `anthropic/claude-haiku-5.5` with a 6,191-token prompt, a turn with no markers wrote and read nothing, while the same turn with the `prompt_caching` helper wrote 6,187 tokens and the repeat read 6,187 at under a tenth of the uncached cost. The billing switch could not be observed, because the probe account has no subscription, so it rests on the docs (`docs/law/nanogpt-api-surface.md`, <https://docs.nano-gpt.com/api-reference/miscellaneous/prompt-caching>).

## Done when

A Claude turn on a pay-as-you-go NanoGPT connection carries cache markers on the wire and a second turn with the same prefix reports `cache_read_input_tokens` above zero; a subscription connection sends no marker.

## Evidence

Filled at landing: what ran and where its output is.
