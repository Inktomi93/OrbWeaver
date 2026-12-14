---
kind: work
status: open
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# Model ids outside the row files carry the model id brand

## What

Brand the model id carriers the typed `orb/model-id-branch` rule cannot see: `match.ids` in `capabilityOverrideSchema` (`packages/contracts`) is `z.string()`, and inside `packages/inference` `CompiledRow.ids` is plain `string`. `match.model` is pattern source that `rows.ts` compiles, not an id, so it stays text.

## Why

The rule recognises a model id by its type, so a model id typed as plain `string` can be branched on by name without the rule refusing it.

## Done when

Each listed carrier is typed with the model id brand at its parse or build boundary, and a planted branch on each one is refused by `orb/model-id-branch`.

## Evidence

Filled at landing: what ran and where its output is.
