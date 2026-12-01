---
kind: bug
status: doing
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,1,1,2,2
area: client
lane: den-fixes
plan: buddy
---

# Two hooks join the workloads room and one builds a tail it throws away

## What

`packages/client/src/features/buddy/surfaces/den-content-surface.tsx:44` and `packages/client/src/features/buddy/components/den-console.tsx:82` each call `useBuddyBuildStream`, so a build joins the same workloads room twice; `LiveBuild` then builds a tail per token, with a `setState` per token, and discards it, and each lifecycle event invalidates twice. Split an invalidation-only hook (mounted only where the Changes view needs it) from the tail hook the console reads.

## Why

Two subscriptions per build cost a render and an invalidation each token for output only one of them shows.

## Done when

One tail subscription per build in the console view; the Changes view invalidates without building a tail; a CT counts the invalidation calls per lifecycle event and finds one.

## Evidence

Filled at landing: what ran and where its output is.
