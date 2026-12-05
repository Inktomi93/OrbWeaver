---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# A stated limit from the OpenRouter and generic list readers gets the same sanity bound as the hosted readers

## What

A stated window or output cap should count only when it is a positive safe integer, and an output cap above its window should be dropped. The hosted readers already apply that bound through `STATED_LIMIT` and `statedLimits` in `packages/inference/src/catalog/endpoint.ts`. The generic `/v1/models` row schema there takes any positive number for its window, and the OpenRouter reader in `packages/inference/src/catalog/openrouter.ts` takes `context_length` as any positive number and `max_completion_tokens` as any number with no check against the window. Reuse the hosted bound; the cap-above-window check applies to OpenRouter, because the generic row states a window only.

## Why

A bad list value becomes a reported limit the preset sliders trust.

## Done when

On OpenRouter and a generic endpoint, a window that is not a positive safe integer, or an output cap above the window, leaves the limit assumed, with a hostile-row case per reader.

## Evidence

Filled at landing: what ran and where its output is.
