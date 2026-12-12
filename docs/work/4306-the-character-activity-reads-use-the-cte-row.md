---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,0
area: character
plan: unwired-code
---

# The character activity reads use the CTE row types they declare

## What

Read the `RoomRecency`, `RoomSeats` and `RankedRooms` members through the character activity query's own typed rows, or derive those types from the drizzle `.with()` selection so nothing restates the return annotation.

Design correction: derive the row types from the drizzle `.with()` selection; do not restate them by hand. The hand-spelled `WithSubqueryWithSelection` types in `packages/server/src/domain/character/persistence/queries.ts` (`RoomRecency`, `RoomSeats`, `RankedRooms`) are deleted.

## Why

The CTE row types restate a return annotation that drizzle `.with()` never reads, so their members show as unread.

## Done when

The activity query's result types derive from its selection, a test reads each member it returns, and the graph rows clear.

## Evidence

Filled at landing: what ran and where its output is.
