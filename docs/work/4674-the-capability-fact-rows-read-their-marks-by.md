---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 1,1,2,2,1
area: client
plan: model-facts
---

# The capability fact rows read their marks by untyped path, so deleting a mark regresses silently

## What

The connection editor's capability rows name the fold's marks as strings: `estimatedBy` and `derivedBy` are `string` on `FactLeaf` (`packages/client/src/lib/fact-types.ts:89,93`), `path` is a `string` too, and `packages/client/src/features/credentials/lib/connection-capability-fact-model.ts:167,169` reads them with `readPath(capability, leaf.estimatedBy)`, which returns `unknown`. Seven rows name a mark path, including `generation.context.inputDerived`. When 4667 deletes those leaves, `readPath` returns `undefined` and every one of those rows stops saying it was assumed or derived and starts reading as reported, with no type error and no runtime error.

## Why

The record exists to stop a guess being indistinguishable from a statement, and this is the exact place a guess is rendered. Deleting the marks without moving these rows breaks the surface the change is for, quietly, and the compiler cannot see it because a path is a string.

## Done when

A capability row reads its source from the leaf's fact instead of naming a mark path; `estimatedBy` and `derivedBy` are gone from `FactLeaf` rather than repointed; `FactLeaf.path` is a typed key chain with `readPath`/`withDeclaredOverride` taking that chain, so a renamed leaf is a `tsc` error; a row whose leaf is a floor guess or an arithmetic derivation still says so from the fact; and a test asserts no capability row names a leaf with a string.

## Evidence

Filled at landing: what ran and where its output is.
