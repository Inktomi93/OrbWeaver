---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: A
scores: 2,2,2,1,2
area: inference
plan: model-facts
---

# The OpenAI Responses route states its prompt-cache facts and offers the 12h lifetime

## What

Extend the cache rows in `packages/inference/src/capability/sources/curated/openai.ts` (they match `api: "chat-completions"` at lines 112-173) to the Responses route. Send `prompt_cache_key` and `prompt_cache_options` there, offer `12h` on GPT-5.6 and later Responses turns only, and price a write by `cache_write_tokens_details`. Chat keeps `30m` (`packages/inference/src/backends/http/response-cache.ts:118,129`).

## Why

Live, implicit caching works on both routes; what Responses lacks is the routing key under load, explicit breakpoints and the `12h` lifetime. Responses takes `12h` and reports `ttl_12h_tokens`; Chat answers 400 `Supported values are: '30m'`. A 12h write costs 2.5x and a 30m write 1.25x, and the SDK folds both into one `cacheWrite` count. A roleplay chat resumed after 30 minutes pays a full rewrite (`docs/law/openai-api-surface.md`, <https://developers.openai.com/api/docs/guides/prompt-caching>).

## Done when

A Responses turn body carries the key and options, a `12h` setting reaches a GPT-5.6 or later Responses body and never a Chat body, and the cost record prices 12h writes at 2.5x.

## Evidence

Filled at landing: what ran and where its output is.
