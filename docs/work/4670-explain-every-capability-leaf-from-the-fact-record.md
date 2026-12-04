---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,2,2,1
area: inference
plan: model-facts
---

# Explain every capability leaf from the fact record, for every kind, with route and cite

## What

The explain contract covers seven generation facts, has no maximum-input or modality fact, covers nothing for embedding or rerank, and its `ExplainedFact` already carries `attempts` for the facts it does cover (`packages/contracts/src/inference/capability/explain.ts:49-54,87-123`) — but the union is hand-written per fact, so a new fact means a new member and the surface always lags the capability by one change. A wrong system-row placement had no explanation until one fact was added; the rest of the turns cells still have none.

## Why

The explainer is where a user learns why a request was refused. It must read the same record the fold produced, or it will always lag the capability by one change.

## Done when

One explain surface reports, for every kind and every axis, the leaf, its value and every attempt that touched it — the source, the value that source left, the outcome, whether it won, and the cite — including the catalog-miss attempt, produced by the single generic `explainOf` walk over the record rather than one hand-written union per fact. It keeps the winner and the miss note the current contract already renders, so nothing a user sees today disappears. The maximum input is one of those facts, and no limit for the input fit is named by the total window; a case pins a cross-route leaf, a derived leaf and a catalog miss to their explanations.

## Evidence

Filled at landing: what ran and where its output is.
