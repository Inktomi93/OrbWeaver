---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,0
area: tests
---

# The physical caller cancellation case waits for the SDK child without a timing race

## What

`tests/server/domain/chat/engine/turn-fault-outcome.suite.int.test.ts` case "a physical caller cancellation records user, never a provider fault" polls one second for the SDK child, which arrived at 545 to 2076 ms across runs on both main and the rv14 branch (`reports/lanes/2026-12-11-rv14-route-verdicts.md` leg 4). Wait on the child's real start signal instead of a wall-clock poll.

## Why

A case that flakes on main hides real reds in every chat merge floor.

## Done when

The case passes ten sequential runs under load with no wall-clock poll.

## Evidence

Filled at landing: what ran and where its output is.
