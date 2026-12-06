---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 1,2,2,1,1
area: server
plan: model-facts
---

# A kept reply's cut call is missing from its stats legs when a completed call precedes it

## What

From the stats money tests lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): when a reply is kept after Stop and an earlier call in the same turn completed, the cut call's estimated spend does not reach the turn's stats legs; this also leaves the two leg-counter branches in `packages/server/src/domain/stats/substrate/rebuild-rollups.ts` unreachable. The lane names it a design fork: which call's legs a kept multi-call turn records.

## Why

Spend the provider billed for the cut call is missing from stats.

## Done when

A kept turn records a leg for every billed call, the completed ones measured and the cut one estimated; live equals Recompute; a case with a completed call before a cut call; the rebuild's leg counters are reachable and pinned.

## Evidence

Filled at landing: what ran and where its output is.
