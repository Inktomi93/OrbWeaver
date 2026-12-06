---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 1,1,1,1,2
area: inference
plan: model-facts
---

# The OpenRouter catalog leaves out ids no route of ours can serve

## What

Read each row's `endpoints` in the OpenRouter `rowSchema` and drop a row whose paths name none of the routes the row declares, which covers every `:batch` row served only by `/api/v1/batches` (`packages/inference/src/catalog/openrouter.ts:31-80,150-177`). Today each `:batch` row stays as its own catalog model aliased to its base for facts, and nothing reads `endpoints`.

## Why

Live, `openai/gpt-oss-20b:batch` on chat answers 404 `... cannot be used with the chat/completions endpoint (adapter DeepInfraBatchAdapter)`, so a user can pick a batch-only id for chat. The reader also never says which routes serve a model (`docs/law/openrouter-api-surface.md`, <https://openrouter.ai/docs/guides/routing/model-variants/overview>).

## Done when

A case with a `:batch` fixture row leaves it out of the listed models, and a row naming a served route stays.

## Evidence

Filled at landing: what ran and where its output is.
