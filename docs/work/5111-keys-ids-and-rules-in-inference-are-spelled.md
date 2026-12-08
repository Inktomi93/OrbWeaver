---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Keys, ids and rules in inference are spelled once

## What

- `packages/contracts/src/inference/modelled-knobs.ts` `modelledKeyName` and `packages/contracts/src/inference/capability/override.ts` `declaredParamKeyName`: one exported function.
- `packages/inference/src/plan/compose.ts` `ENABLE_THINKING_KEY` and `packages/inference/src/plan/reasoning.ts` `ENABLE_THINKING_KWARG`: one constant.
- `reasoning.ts` `anthropicEffortOf` and `googleSpelling`: build the level text from `ANTHROPIC_EFFORTS` and the Google level values in `packages/inference/src/contract/compose.ts`.
- `packages/inference/src/roles/runtime-reads.ts` `DEFAULT_MODEL_KIND` and `packages/inference/src/resolve/resolve-task.ts` `?? "generation"`: one constant.
- `packages/inference/src/capability/sources/curated/local-light.ts` and `packages/contracts/src/inference/tasks.ts` `LOCAL_LIGHT_SEED_ROWS`: one constant per model id used by the seed and its curated row, no positional `LOCAL_LIGHT_SEED_ROWS[0]`, and a test that every seed `model` and `earlierModels` id has a curated row.

## Why

Each rule or key has two homes kept in step by hand, and a seed reorder points the embedding row at the reranker with no failure.

## Done when

`rg` finds each key, id and default in one declaration, and the seed-coverage test fails when a seed id loses its curated row.

## Evidence

Filled at landing: what ran and where its output is.
