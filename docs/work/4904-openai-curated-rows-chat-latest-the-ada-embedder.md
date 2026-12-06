---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,0,1
area: inference
plan: model-facts
---

# OpenAI curated rows: chat-latest, the ada embedder and the Responses output floor

## What

(a) Add a generation row for `chat-latest`: no reasoning, a 400K window, text and image input and its price (`packages/inference/src/capability/sources/curated/openai.ts:194` is the family it matches without facts). (b) Add an embedder row for `text-embedding-ada-002`: width 1536 and no `dimensions` (`packages/inference/src/capability/sources/curated/embedders.ts`). (c) State a Responses `max_output_tokens` floor of 16 where the rows say `min: 1` (`curated/openai.ts:531-604`).

## Why

Live, `chat-latest` serves Chat with 200 and matches no row, `text-embedding-ada-002` answers 400 `This model does not support specifying dimensions` to `dimensions: 256`, and Responses answers 400 `integer_below_min_value` under 16. No caller sends under 16 on Responses today, so (c) guards the next one (`docs/law/openai-api-surface.md`).

## Done when

Table tests resolve each row's facts, and a cap below the floor on Responses is refused before the request.

## Evidence

Filled at landing: what ran and where its output is.
