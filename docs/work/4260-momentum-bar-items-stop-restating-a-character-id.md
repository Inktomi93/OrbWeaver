---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: D
area: stats
lane: wt/agent-a475cc31a5b2a225e
plan: unwired-code
---

# Momentum bar items stop restating a character id they never read

## What

Drop `characterId` from `MomentumBarRow` and the structural parameter of `momentumBarItems` in `packages/client/src/features/stats/lib/analytics-view-model.ts`, and from `MomentumRow` in `packages/client/src/features/stats/lib/local-calendar-folds.ts`, or read it where the bar keys its rows, so the declared contracts match what the code reads.

## Why

The unwired graph reports `MomentumBarRow.characterId` as unread; the parameter promises a member the function no longer uses.

## Done when

The stats CTs pass and the graph reports no `characterId` row on the momentum bar types.

## Evidence

Filled at landing: what ran and where its output is.
