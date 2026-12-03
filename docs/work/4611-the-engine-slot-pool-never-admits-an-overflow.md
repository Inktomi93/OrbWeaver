---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: C
scores: 1,0,1,1,1
area: tooling
lane: test-infra
plan: buddy
---

# The engine slot pool never admits an overflow run

## What

`engineHostSlotPool` in `tooling/src/floor/host/host-slots.ts` inherits the shared overflow ladder, so `admitHead` admits a waiting live run once it waits past the ceiling while the first run still holds the engine. The engine pool must queue without overflow.

## Why

An overflow run pins its own lane and evicts the holder's model, which is the lane-swap defect this pool exists to stop, and the live global setup promises to wait and never swap. Reproduced with a fake clock.

## Done when

A tooling test with an injected clock proves a second engine waiter past the ceiling is not admitted while the holder lives, red before the fix.

## Evidence

Filled at landing: what ran and where its output is.
