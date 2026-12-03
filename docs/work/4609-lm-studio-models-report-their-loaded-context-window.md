---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: inference-window
---

# LM Studio models report their loaded context window

## What

`lmStudioFacts` in `packages/inference/src/catalog/endpoint.ts` stores `max_context_length` as `contextLength`. Read `loaded_context_length` for the running window and keep the maximum only where the schema has a field for it.

## Why

A model loaded below its maximum resolves with the maximum as its stated window, so the buddy role check passes and steps are sized past what the server accepts. Behind llama-swap the stated window also stops `fillStatedLane` from reading the proxy's correct lane window. The proxy detect test asserts the wrong value.

## Done when

`tests/inference/catalog/detect-proxy.int.test.ts` asserts the loaded window for an LM Studio row loaded below its maximum, red before the fix.

## Evidence

Filled at landing: what ran and where its output is.
