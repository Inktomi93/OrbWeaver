---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: rpg
plan: ideas
---

# A tracker definition can bound how far one turn moves it

## What

From `docs/plans/ideas/design.md`: optional fields on the tracker definition: a floor, a switch that clamps to the ceiling, and a largest step per turn. The applier applies them after the sum; a value outside the bound is clamped and the tool-call record says so. Lands in `packages/contracts/src/rpg/tracker.ts` and `applyTrackerWrites`; the wallet path `applyWalletDeltas` has the same open amount and needs the same choice. The comment on `trackerCeiling` names a delta clamp that does not exist; fix it in this change.

## Why

An unread meter starts at its ceiling and an unclamped delta can push it past (proven in 5339: 100 plus 7 reads 107); the recorded design makes the bound an opt-in per tracker, not a global clamp.

## Done when

A meter with the clamp switch reads its ceiling after a delta past it, the tool-call row records the clamp, and a meter without it still reads 107.

## Evidence

Filled at landing: what ran and where its output is.
