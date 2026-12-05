---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 3,1,1,0,3
area: inference
plan: model-facts
---

# A facts read names its reach with two booleans instead of one mode

## What

The resolver's read args carry `cachedFacts` (held facts only) and `listFacts` (the model list, no per-model probe) as two optional booleans in `packages/inference/src/contract/task-resolution.ts`, with held outranking list. `packages/inference/src/resolve/resolve-task.ts` folds them to the internal `FactsReach` (`held`, `list`, `full`). A single reach field on the resolve args closes the combination by type; the callers are the connection verbs, the refinery schema plan and the connection router.

## Why

Two flags that exclude each other leave an impossible combination open that the code resolves by precedence.

## Done when

The resolve args take one reach field of held or list, every caller and fixture passes it, and no boolean pair remains.

## Evidence

Filled at landing: what ran and where its output is.
