---
kind: bug
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: inference
plan: unwired-code
---

# cacheDepthCovering stops restating a toolExchange no caller passes

## What

Drop `toolExchange` from the parameter of `cacheDepthCovering` (`packages/inference/src/backends/wire/cache-control.ts`), or make its callers in `chat/assembly/shape.ts` and `chat/substrate/wire-history.ts` pass it.

## Why

The owner verdict says the member is read through a restated history row type, but neither caller supplies it, so the tool-exchange handling never runs on this path.

## Done when

The parameter matches what callers pass or the callers supply the member with a test, and the graph reports no `cacheDepthCovering.toolExchange` row.

## Evidence

Filled at landing: what ran and where its output is.
