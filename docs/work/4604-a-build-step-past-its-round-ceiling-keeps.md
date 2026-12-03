---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: B
scores: 1,1,2,1,1
area: buddy
lane: buddy-security
plan: buddy
---

# A build step past its round ceiling keeps its record and its spend

## What

In `packages/server/src/domain/buddy/verbs/loop.ts` a step whose turn ends on the round ceiling (`error_max_turns`, read as aborted) rethrows because its calls ran, skipping `storeStep` and `chargeSpend`. Store the step's calls and charge its usage, then end the build with a named round-ceiling outcome instead of generic `failed`.

## Why

The per-step ceiling dropped sharply, so a step that runs past it now loses its transcript entries and its spend while its workspace edits stay. The workspace limit and the ledger undercount, and the outcome is not the named one the ceiling work asked for. Confirmed by reading the path end to end.

## Done when

`tests/server/domain/buddy/verbs/loop-rounds.int.test.ts` reads back, after a step that hits the ceiling, the step's tool entries in the transcript, its charged spend, and the named outcome, red before the fix.

## Evidence

Filled at landing: what ran and where its output is.
