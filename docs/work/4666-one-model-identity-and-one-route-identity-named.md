---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,2,3,2
area: inference
plan: model-facts
---

# One model identity and one route identity, named in one home and persisted

## What

`factsModel` exists on the wire but is fed ad hoc: `canonical_slug` is not persisted, alias folding runs only for the OpenRouter dialect (`factsModelFor`), several resolve sites key on dialect rather than the row, and the route key used by capability cells includes fields (`samplerEnvelope`, `nativeChat`) that no single identity function names. `sameModelId` and `normalizeModelId` are separate normalisers that can drift from the curated patterns.

## Why

Every later stage keys on these two identities. Changing a key after rows and facts are written is the one migration that cannot be cheap, so the identity must be named once and everything must read it.

## Done when

A model key (canonical id, dotted/dashed/dated spellings folded, aliases unresolved to their target) and a route key (provider, wire, api, nativeChat, samplerEnvelope) each have one home; `canonical_slug` is persisted; every dialect-keyed and pattern-keyed site reads the identity rather than spelling it; cases pin the fold and refuse to merge a free variant with its paid model or a preview with its GA id.

## Evidence

Filled at landing: what ran and where its output is.
