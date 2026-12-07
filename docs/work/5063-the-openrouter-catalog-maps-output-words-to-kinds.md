---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,0,1,0,1
area: inference
lane: wt/agent-af0369a97a55f8581
plan: model-facts
---

# The OpenRouter catalog maps output words to kinds through one table

## What

- `packages/inference/src/catalog/readers/openrouter.ts:384` `KIND_LISTS`, `:160` `kindOf`, `:176` `unknownModalitiesOf`: one table from output word to kind, read by the query list, the kind read and the modality filter.
  P3 pointers: reports/inference-crunch/shard-6.md lines 11, 13, 23-31; reports/inference-crunch/shard-7.md line 39; reports/inference-crunch/shard-8.md lines 69, 71

## Why

A kind list added to `KIND_LISTS` is read as generation by `kindOf`.

## Done when

rg finds the `"embeddings"` and `"rerank"` output words only in the one table in `packages/inference/src/catalog/readers/openrouter.ts`.

## Evidence

Filled at landing: what ran and where its output is.
