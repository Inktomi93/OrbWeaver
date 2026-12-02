---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tests
lane: tooling-reds
plan: buddy
---

# The migrated-clone fixture inserts users without the column a later migration added

## What

Two cases in `tests/tooling/snap/ops/persistence/stage-migrated-clone.int.test.ts` insert a `users` row without `external_issuer`, which their fixture baseline predates, so both fail on clean main. They reproduce at main with none of the snap lane's edits.

## Why

They are the other two reds in `pnpm test:tools`, which runs before a push, so the suite is red for a fixture that has aged out of the schema rather than for anything under test.

## Done when

The clone fixture seeds the users row the shipped schema requires, both cases pass, and the case states which baseline it starts from so the next column addition is visible where it bites.

## Evidence

Filled at landing: what ran and where its output is.
