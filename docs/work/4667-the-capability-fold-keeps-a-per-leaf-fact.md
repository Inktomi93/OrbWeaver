---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: S
scores: 3,2,3,3,2
area: inference
plan: model-facts
---

# The capability fold keeps a per-leaf fact record with provenance, not a nested patch and estimation bits

## What

Synthesis merges partial patches one level deep and tracks estimation with separate booleans (`windowEstimated`, `maxTokensEstimated`, `dimsEstimated`, `modalitiesEstimated`). A fact's tier is known to the fold but is not kept per leaf, the attempts survive only in the explain trace, and no attempt carries the route or the cite. A guessed leaf and a stated one are indistinguishable to every reader except the explainer.

## Why

Estimation, attribution and cross-route merging are three readers of the same fact, and today each is a separate mechanism. One typed per-leaf record makes them one: a guess is a property of the fact, a source is a property of the fact, and a route is a property of the fact.

## Done when

An internal record maps each allowed leaf, per kind, to `{value, tier, sourceRoute, cite, derived}`; synthesis fills it; the external `declared` patch and plugin manifest shapes stay as they are; no `*Estimated` boolean remains; explain and the client fact rows read the record; a case shows a stated leaf, a measured leaf and a derived leaf each carrying their own source.

## Evidence

Filled at landing: what ran and where its output is.
