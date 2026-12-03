---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
lane: capability-shapes
plan: model-facts
---

# The turns cells have no explanation surface

## What

`packages/inference/src/capability/explain.ts:31-40` does not cover `turns`. System-row placement, prefill and continuation rules — the cells that decide what a request looks like — are therefore the one axis with no explanation of where a value came from.

## Why

Mid-conversation system rows and prefill are exactly where a provider quirk bites, and they are the axis a person cannot debug from the current explainer.

## Done when

`resolveExplain` covers the turns cells with the same tier, source and cite the other axes carry, and a case pins a wrong system-row placement to its explanation.

## Evidence

Filled at landing: what ran and where its output is.
