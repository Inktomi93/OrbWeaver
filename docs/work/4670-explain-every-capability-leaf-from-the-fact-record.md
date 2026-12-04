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

The explain contract covers six generation facts, has no maximum-input or modality fact, carries only a tier with no route and no cite, and covers nothing for embedding or rerank. A wrong system-row placement had no explanation until 4649 added one fact; the rest of the turns cells still have none.

## Why

The explainer is where a user learns why a request was refused. It must read the same record the fold produced, or it will always lag the capability by one change.

## Done when

One explain surface reads the fact record and reports, for every kind and every axis, the leaf, its value, its tier, the route that stated it, its cite and whether it was derived; 4645's maximum-input fact is part of it; a case pins a cross-route and a derived leaf to their explanations.

## Evidence

Filled at landing: what ran and where its output is.
