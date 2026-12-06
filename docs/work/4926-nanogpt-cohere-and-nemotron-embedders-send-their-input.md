---
kind: bug
status: doing
updated: 2026-12-06
priority: P1
challenge: B
scores: 2,1,2,1,2
area: inference
lane: wt/agent-acf048dc2619f092f
plan: model-facts
---

# NanoGPT Cohere and Nemotron embedders send their input type

## What

Read `input_types` from `/api/v1/embedding-models` (`packages/inference/src/catalog/endpoint.ts:245-253` drops it) and send each model's own word for query and for document: `search_query` and `search_document` on Cohere Embed 5, `query` and `document` on Nemotron. The backend sends `input_type` only when the curated row sets `takesInputType` (`packages/inference/src/backends/openai-compat/embed.ts:41-43,227`), and only Perplexity has such a row (`packages/inference/src/capability/sources/curated/embedders.ts:8-21`).

## Why

Live, `cohere/embed-5-fast` with no `input_type` answers 400 `unsupported_input_format`, and Nemotron answers `input_type must be query, document, or passage for this model`. With `search_document` Cohere answers 200 and 2,048 dimensions. Both embedders fail every call today (`docs/law/nanogpt-api-surface.md`, <https://docs.nano-gpt.com/api-reference/endpoint/embedding-models>).

## Done when

A Cohere Embed 5 document embed and query embed on the NanoGPT row both return vectors against a responder that refuses a missing input type, and the same holds for Nemotron.

## Evidence

Filled at landing: what ran and where its output is.
