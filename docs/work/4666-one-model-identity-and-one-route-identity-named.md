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

`factsModel` exists on the wire but is fed ad hoc: alias folding runs only for the OpenRouter dialect (`factsModelFor`), several resolve sites key on the dialect rather than the row, and the route key used by capability cells includes fields (`samplerEnvelope`, `nativeChat`) that no single function names. The raw `canonical_slug` has no column of its own, though the identity derived from it is already persisted as `aliasOf`. `sameModelId` and `normalizeModelId` are separate normalisers that can drift from the curated patterns.

## Why

Every later stage keys on these two identities. Changing a key after rows and facts are written is the one migration that cannot be cheap, so the identity must be named once and everything must read it.

## Done when

A model key (canonical id, dotted, dashed and dated spellings folded, an alias resolved to its target for facts while the alias id still resolves) and a route key (provider, wire, api, nativeChat, samplerEnvelope) each have one home; every dialect-keyed and pattern-keyed site reads it, and the duplicate spellings (`factsModelFor`, `sameModelId`, `normalizeModelId`, `alias_target`) are gone rather than joined by an eighth; the canonical key never enters `connectionFingerprint`, `embedSpaceOf` or the space tag; the dated-snapshot cache rows fold through the same key instead of a per-row regex, which absorbs the old dated-row defect; cases pin the fold and refuse to merge a free variant with its paid model or a preview with its GA id. The 64 call sites move in one landing by a codemod with fixtures, its dry run reconciled against an independent count of the same shape, and assert mode proving the new key type is no wider at each site; a lint rule lands at zero so a removed spelling cannot come back; no alias and no `@deprecated` export remains.

## Evidence

Filled at landing: what ran and where its output is.
