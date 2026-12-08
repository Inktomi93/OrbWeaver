---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
plan: model-facts
---

# Inference states no silent default for device, image vectors, sleep or a failed warm

## What

- `packages/inference/src/backends/local-light/model-cache.ts` `resolveDevice` and `LOCAL_LIGHT_DEVICE` in `packages/server/src/foundation/env/record/index.ts`: refuse a device outside the library's vocabulary at boot, not run on the CPU.
- `packages/inference/src/backends/openai-compat/image-embed.ts`: refuse an empty `data` array the way `embed.ts` refuses a count mismatch.
- `packages/inference/src/backends/openai-compat/reachability.ts` `readsAsleep`: read the sleeping state the route declares on `features.sleep`, not vLLM's body keys for every row.
- `packages/inference/src/resolve/fact-warm.ts` `warmedOrCached`: narrow the catch to the faults the ruling contains, log them, and rethrow the rest.

## Why

A mistyped device, an empty image reply, another server's sleep body and a programmer error in a warm each become a plausible answer with no warning (standard 9, type law 6).

## Done when

Tests show a bad device refused at boot, an empty image reply refused, a declared non-vLLM sleep body read, and a non-provider error from the warm rethrown, each red first.

## Evidence

Filled at landing: what ran and where its output is.
