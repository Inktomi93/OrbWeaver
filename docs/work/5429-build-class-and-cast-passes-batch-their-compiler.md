---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: unwired-code
---

# Build class and cast passes batch their compiler questions

## What

From the unwired full read (g1) and lane A's closure table: `#castChains`, `#classFacts`, `#settleClasses` and `#typedDocs` in `tooling/src/unwired/engine/build.ts` ask the compiler per item, and `sdkSurface` runs per apart world.

## Why

Each per-item round trip adds a compiler wait per class or cast over the whole tree.

## Done when

Each pass batches its questions per chunk or fixpoint level, `sdkSurface` runs once per build, rows are unchanged on the parity tree and the request bounds drop.

## Evidence

Filled at landing: what ran and where its output is.
