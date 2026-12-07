---
kind: bug
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 2,1,2,1,2
area: inference
lane: wt/agent-a9335882c567531f6
plan: model-facts
---

# cacheDepthCovering reads the tool exchange its callers pass

## What

Wire `toolExchange` into `cacheDepthCovering` (`packages/inference/src/backends/wire/cache-control.ts`): make its callers in `chat/assembly/shape.ts` and `chat/substrate/wire-history.ts` pass the history row's `toolExchange`, so the cache depth skips tool exchanges as the function intends. Owner ruling: wire, not delete.

## Why

The owner verdict says the member is read through a restated history row type, but neither caller supplies it, so the tool-exchange handling never runs on this path.

## Done when

Both callers pass `toolExchange`; a red-first test through the chat assembly door shows a tool exchange changes the cache depth; the graph reports no `cacheDepthCovering.toolExchange` row.

## Evidence

Filled at landing: what ran and where its output is.
