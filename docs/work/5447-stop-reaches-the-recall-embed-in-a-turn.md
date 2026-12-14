---
kind: bug
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: chat
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# Stop reaches the recall embed in a turn's gather

## What

Stop now reaches a turn's resolve step, but the recall embed in the gather step still runs to completion under the turn's signal, and the gather half has no failing case.

## Why

A user who presses Stop keeps paying for an embed call the turn will not use.

## Done when

The recall embed takes the turn's signal, and a case where Stop lands during gather is red before the fix and green after.

## Evidence

Filled at landing: what ran and where its output is.
