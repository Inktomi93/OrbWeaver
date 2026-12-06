---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,0,1,1,0
area: inference
plan: model-facts
---

# OpenAI embed batches stay under the request token cap

## What

State `embedBatch.maxTokens: 300000` on the OpenAI row (`packages/contracts/src/inference/builtin-providers.ts:139-176`). `packBatches` already splits on `maxTokens` and the OpenAI row leaves it unset (`packages/inference/src/backends/openai-compat/embed.ts:97-105,231-232`).

## Why

Live, a batch of long inputs answers 400 `Requested 460800 tokens, max 300000 tokens per request` with code `max_tokens_per_request`, and the whole batch fails (`req_66c11b9d070d4253a494bd30982ff0ad`, `docs/law/openai-api-surface.md`).

## Done when

An embed case with long inputs splits into requests under the cap against the OpenAI responder of the testkit, and no request carries more tokens than the cap.

## Evidence

Filled at landing: what ran and where its output is.
