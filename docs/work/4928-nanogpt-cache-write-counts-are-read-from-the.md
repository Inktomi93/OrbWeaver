---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,0,2,0,1
area: inference
plan: model-facts
---

# NanoGPT cache write counts are read from the Anthropic-style usage keys

## What

Make `openAiCompatConvertUsage` read top-level `cache_creation_input_tokens` and `cache_read_input_tokens` when present, beside `prompt_tokens_details` (`packages/inference/src/backends/openai-compat/usage.ts:34-49,82-83`). Put the read in the shared converter as a vocabulary read, not in a NanoGPT branch.

## Why

Live, NanoGPT reports cache writes only as `cache_creation_input_tokens`; `prompt_tokens_details.cache_write_tokens` never appeared. Reads already arrive in `prompt_tokens_details.cached_tokens` and are read. Once Claude caching lands, every write would record as zero (`docs/law/nanogpt-api-surface.md`).

## Done when

A recorded NanoGPT usage frame with `cache_creation_input_tokens` yields a cache-write count on the turn, and a frame with `cache_write_tokens` reads as before.

## Evidence

Filled at landing: what ran and where its output is.
