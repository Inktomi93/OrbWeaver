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

Inside the rebuilt package, an internal record maps every leaf, per kind, to its value and every attempt in order with its outcome and winner, and is the fold's only output; granularity comes from one `LEAF_GRANULARITY` declaration in contracts keyed by key tuples, never dotted paths; the projection is one small mapped type per block (the design's declared retreat, since the generic form does not round-trip), proven by a `.test-d.ts` of mutual assignability per block plus one assertion per granularity class, and by a runtime walk that enumerates the zod leaves; the five post-fold passes become derived attempts; the package still projects today's `Capability`, marks included and derived from the attempts, so parity holds and nothing crosses the door; a case shows a stated, a measured and a derived leaf each carrying its own source. The mark deletion and the app-side sweep belong to the swap (4685, 4674, 4677).

## Evidence

Filled at landing: what ran and where its output is.
