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

Synthesis merges partial patches one level deep and then re-derives facts the merge threw away, in five passes after the fold: `withInputLimit`, `withDeclaredLimits`, `withTurnsProvenance`, `withDeclaredNoTools` and the family floor, plus an insert-then-strip dance around `windowEstimated` and `maxTokensEstimated` (`capability/synthesize.ts:173-195`). Provenance is therefore a set of booleans riding on the value objects, and `capability/explain.ts` keeps a second, hand-written provenance model beside it. A guessed leaf and a stated one are distinguishable only by reading a mark whose meaning depends on which pass wrote it.

## Why

Estimation, attribution and cross-route merging are three readers of the same fact, and today each is a separate mechanism. One typed per-leaf record makes them one: a guess is a property of the fact, a source is a property of the fact, and a route is a property of the fact. The five post-fold passes are the fold saying it could not keep what it knew.

## Done when

An internal record maps every leaf, per kind, to a value with its every attempt and its derivation, and is the fold's only output; the record mirrors the capability's nesting with `LEAF_GRANULARITY` in contracts as its one declaration of granularity; the projection and the explanation are recursive mapped types with no path, no per-leaf switch and no cast; the external `declared` patch and plugin manifest shapes stay as they are; no `*Estimated` boolean remains and the post-fold passes are derived facts. **The mark sweep is app-side only**: the old package's readers die with it at the swap, while the server, client and contracts files that name a mark move by codemod in that same landing, reconciled against a count of the same shape. Assert mode proves the fact type is no wider where a site's type changes, and a rule lands at zero so a mark-shaped leaf or an untyped leaf path cannot return; a case shows a stated leaf, a measured leaf and a derived leaf each carrying its own source.

## Evidence

Filled at landing: what ran and where its output is.
