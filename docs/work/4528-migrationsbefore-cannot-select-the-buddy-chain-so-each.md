---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,0
area: tests
lane: tests-polish
plan: buddy
---

# migrationsBefore cannot select the buddy chain, so each buddy replay carries its own helper

## What

`migrationsBefore` (`tests/support/node/db.ts:109`) takes a migration name and no chain directory, so it always resolves against the main chain. The buddy chain is a separate journal, so `tests/db/migrations/buddy-build-rebuild-replay.int.test.ts` carries a local twelve-line helper that opens `packages/db/src/buddy/migrations` and builds the prior chain itself.

## Why

Every buddy migration replay will copy that helper, and a copy of the chain loader is exactly the kind of second shape that drifts — the first one to diverge starts replaying the wrong journal without failing loudly.

## Done when

`migrationsBefore` (or a sibling it exports) takes the chain to read, the buddy replay uses it with no local helper, and a case proves a buddy-chain migration name resolves to the buddy journal rather than the main one.

## Evidence

Filled at landing: what ran and where its output is.
