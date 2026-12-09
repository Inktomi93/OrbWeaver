---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 2,0,1,1,1
area: inference
plan: model-facts
---

# Inference callers import each contract file directly, and the contract barrel goes

## What

`packages/inference/src/contract/index.ts` re-exports the contract files, and backends, roles and capability import through it. `contract/` is a grouping area like `plan/`, whose stated reason (`docs/law/inference-model-facts-detail.md`, the grouping-area bullet) is that a barrel there becomes a hand-maintained list. Repoint each import to the contract file that declares the name with a codemod, delete the barrel, and refuse a barrel under a grouping area in `.dependency-cruiser.ts`. Owner question first: whether the barrel is kept on purpose. Evidence: a module-level dependency-cruiser graph of `packages/inference/src` (JSON export, collapsed per module).

## Why

Every backend depends on every re-exported contract file through the barrel, which hides the real coupling and contradicts the grouping-area ruling, and no rule catches it because a file under a grouping area counts as a door.

## Done when

No inference file imports `contract/index.ts`, the barrel is deleted, and a dependency-cruiser rule refuses an `index.ts` under a grouping area.

## Evidence

Filled at landing: what ran and where its output is.
