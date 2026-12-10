---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: C
scores: 1,1,1,1,0
area: server
plan: model-facts
---

# Embedding rebuild confirm names every cause and old generations gain their facts

## What

From `reports/code-reviewer/2026-12-10-two-day-server-db.md`: the recorded space facts are narrower than what decides a move, so re-binding to a second connection with the same model and server confirms a rebuild with no named cause (`primitives/embedding-generation/index.ts`); a generation minted before the space facts column never gains its facts while live (`generation.ts`, compare `adoptNarrowedFingerprint`); the quality-fold replay test uses literal preset ids and skips owner and stamp columns; `turn-fault-outcome.suite.int.test.ts` was loosened to a substring; leaf reasons reach the user with code markup and an unset API reads as changed from not set to none.

## Why

A rebuild confirm that names no cause asks the user to approve a costly rebuild blind, and the loosened tests no longer pin what they claim.

## Done when

The confirm names a cause for every move it announces, a live pre-column generation gains its facts, the replay test checks every rebuilt column, the fault test asserts the full words, and leaf reasons render as plain words.

## Evidence

Filled at landing: what ran and where its output is.
