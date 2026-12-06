---
kind: work
status: doing
updated: 2026-12-06
priority: P2
challenge: B
scores: 3,1,1,2,1
area: inference
lane: wt/agent-ad153cda0ec33e682
plan: model-facts
---

# A model's announced shutdown date shows beside the model before it fails

## What

Read the shutdown fields the model lists already carry into the catalog entry: OpenAI `shutdown_date` (`packages/inference/src/catalog/endpoint.ts:34-39` drops it), OpenRouter `expiration_date` (the `rowSchema` in `packages/inference/src/catalog/openrouter.ts:31-80`) and NanoGPT `retirement_date` and `successor` (`packages/inference/src/catalog/endpoint.ts:199-235`). Show the date and the successor on the model in the picker and on the connection.

## Why

OpenAI is shutting down `gpt-5`, `gpt-5-mini`, `gpt-5-nano` and `o3` soon, and `gpt-4o` after them; the live list states each date (`docs/law/openai-api-surface.md`). OpenRouter lists an expiry on some rows (`docs/law/openrouter-api-surface.md`) and NanoGPT lists a retirement and successor (`docs/law/nanogpt-api-surface.md`). A user finds out when the turn fails.

## Done when

A catalog case reads a dated row from a recorded list of each vendor. The client shows the date and the successor on that model, checked with `pnpm snap` of the model picker.

## Evidence

Filled at landing: what ran and where its output is.
