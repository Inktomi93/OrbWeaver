---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: A
scores: 2,2,2,2,1
area: tests
lane: live-harness
plan: buddy
---

# The live rule case watches a chip event that cannot be replayed, so a late open fails it

## What

The scorecard's rule case asserts the chips it names from the rule's stored choices, but the chip is delivered as a **live-only bus event** (`apply-quick-reply-event.ts:8-10`) with no replay: a client that opens the Den after the event has passed never sees it.

Measured on the hosted side: the case opened the Den three times and lost the event on all three, while every host fact held beforehand — the draft waiting, applied, the rule enabled, both rules `fired`. A rerun passed. That is a harness race, not a model failure.

## Why

The live suite's rule is to judge on host facts; a case that judges on a no-replay UI event violates it in the one way that looks like a model error. It also teaches the reader the hosted model failed when the harness did.

## Done when

The case waits for the chip on a subscription opened before the action that raises it (or judges the stored rule and its fire instead of the transient chip), and a late open cannot fail it; a rerun of the same path is deterministic.

## Evidence

Filled at landing: what ran and where its output is.
