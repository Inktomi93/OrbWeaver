---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: server
lane: replay-coverage
plan: buddy
---

# Three of the rebuilt tables still have no row-level replay of the migration that rebuilt them

## What

The drawn-sheet rebuild now has a replay case (`tests/db/schema/drawn-sheet-number-backfill.repo.int.test.ts`) and `workloads`/`workload_schedules` are covered inside the kind-rebuild case. `notifications` and `agent_grants` from the main chain, and `buddy_builds` from the buddy chain's `0002`, have none: no case seeds a row on the pre-migration chain, runs the rebuild and reads the row back.

## Why

Every one of those rebuilds copies rows into a new table and drops the old one. A copy that names a column the old table does not have, or drops one it does, is a silent data loss that a schema-only test cannot see — the drawn-sheet case above is the proof, it caught exactly that class.

## Done when

Each rebuilt table has a replay case that seeds the prior chain, runs the shipped migrations and asserts every stored column survives with its value; a case that has to change a fixture to pass says why in its comment.

## Evidence

Filled at landing: what ran and where its output is.
