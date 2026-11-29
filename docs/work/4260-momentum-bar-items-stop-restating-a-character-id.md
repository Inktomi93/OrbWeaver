---
kind: work
status: open
updated: 2026-11-29
priority: P3
challenge: D
area: stats
plan: unwired-code
---

# Momentum bar items stop restating a character id they never read

## What

Drop `characterId` from the structural parameter of `momentumBarItems` and from `MomentumBarRow` in `packages/client/src/features/stats/lib/analytics-view-model.ts`, or read it where the bar keys its rows, so the declared contract matches what the code reads.

## Why

The unwired graph reports `MomentumBarRow.characterId` as unread; the parameter promises a member the function no longer uses.

## Done when

The stats CTs pass and the graph reports no `characterId` row on the momentum bar types.

## Evidence

Filled at landing: what ran and where its output is.
