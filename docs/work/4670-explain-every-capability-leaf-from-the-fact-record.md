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

The explain contract covers a handful of generation facts, has no maximum-input or modality fact, carries only a tier with no route and no cite, and covers nothing for embedding or rerank. A wrong system-row placement had no explanation until one fact was added; the rest of the turns cells still have none. Its header already warns that a consumer must not re-derive a fact from the capability's marks, which is what the per-fact hand-written union forces every consumer to do.

## Why

The explainer is where a user learns why a request was refused. It must read the same record the fold produced, or it will always lag the capability by one change.

## Done when

One explain surface reports, for every kind and every axis, the leaf, its value, its tier, the route that stated it, its cite and whether it was derived, produced by the single generic `explainOf` walk over the record rather than one hand-written union per fact; the maximum input is one of those facts, and no limit for the input fit is named by the total window; a case pins a cross-route leaf and a derived leaf to their explanations.

## Evidence

Filled at landing: what ran and where its output is.
