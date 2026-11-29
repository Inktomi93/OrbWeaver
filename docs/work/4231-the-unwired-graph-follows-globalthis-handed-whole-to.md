---
kind: tooling
status: doing
updated: 2026-11-29
priority: P2
challenge: A
area: tooling
lane: claude-b
plan: unwired-code
---

# The unwired graph follows globalThis handed whole to Reflect and prototype calls

## What

When globalThis is passed whole to Reflect.get, .call or Object.getPrototypeOf, the graph credits everything reachable from it, including the \_\_orb dev bridge, so unread bridge members such as OrbDebugHandle.isReady, OrbRingMetadata.lifetime, QuerySummary.stale and MotionFlagRecord.overBudget show only writes yet count as read.

## Why

A whole-object escape that credits every member hides real unread members, the same defect D360 rules out for dumps.

## Done when

A whole globalThis escape credits no member by itself; members read by name through the bridge stay credited; the four members above are listed with planted cases red-first; a whole-tree graph run shows the change.

## Evidence

Filled at landing: what ran and where its output is.
