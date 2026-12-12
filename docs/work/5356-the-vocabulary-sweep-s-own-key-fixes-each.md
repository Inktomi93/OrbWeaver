---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,0,0,1,1
area: tests
plan: typed-enforcers
---

# The vocabulary sweep's own-key fixes each have a test

## What

The 5308 and 5309 sweeps changed four behaviors with no test (`reports/code-reviewer/2026-12-12-vocabulary-sweeps-review.md` F3): shiki `supportsLanguage("constructor")` now false, `DenRoomPicker` ignoring a null clear, the rpg `merge.ts` own-key read of `KEYED_ARRAYS` (reachable through `#server/...` as `tests/server/domain/settings/substrate/merge.test.ts` does), and the glyph maps' own-key read. Add one case per behavior at its own door.

## Why

A behavior fix with no test regresses silently on the next refactor.

## Done when

Each of the four behaviors has a case that fails when the inherited-key read is restored.

## Evidence

Filled at landing: what ran and where its output is.
