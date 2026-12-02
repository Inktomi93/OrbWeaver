---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 1,2,2,2,2
area: client
lane: den-regressions
plan: buddy
---

# The only CT proving a hatch refusal names the pick was deleted, and the refusal still uses it

## What

`dadd11c958` removed the hatch-refusal case from `den.ct.tsx`: the block that told a refused hatch's alert apart and asserted it contains the connection's name and "Context window". What remains asserts only the subject (`tests/client/features/buddy/den.ct.tsx:617`).

The live path still prints the pick's name for exactly that reason: the popup is gone when the line reads, so the refusal carries it (`packages/client/src/features/buddy/components/den-hatch.tsx:27,50` → `features/buddy/lib/connection-refusal.ts:122`).

## Why

The refusal exists to tell a user WHICH connection to fix after the popup has closed. With the case gone, a regression to a nameless refusal would pass the suite, and the one sentence a refused hatch depends on would rot unnoticed.

## Done when

A CT re-proves that a refused hatch names the connection's own label and the field to change, red first against a refusal that drops the model's name.

## Evidence

Filled at landing: what ran and where its output is.
