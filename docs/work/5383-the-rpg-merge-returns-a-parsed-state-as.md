---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 1,1,2,1,2
area: rpg
plan: typed-enforcers
---

# The rpg merge returns a parsed state as a result

## What

`applyLockedPatch` and `applyLockedPatchTracked` in `packages/server/src/domain/rpg/substrate/merge.ts` name `mergeAt`'s untyped record as the caller's state. A parse inside them would throw from staging's `stage()` after the bad patch is already on `bucket.patches`, so the flush would replay it. Make the merge answer a parse result, and make each caller drop a refused patch as errors-as-data before it reaches `bucket.patches`; then turn on the type-parameter cast check of `orb/no-unsafe-cast` held out of 3082, at zero. Source: lane te32 report.

## Why

A cast states a shape the merge never checked; a bad tool patch reaches stored state unchecked until the write boundary.

## Done when

The merge returns a parse result, a red case shows a shape-breaking patch dropped before staging, and the type-parameter cast check of `orb/no-unsafe-cast` is on at zero.

## Evidence

Filled at landing: what ran and where its output is.
