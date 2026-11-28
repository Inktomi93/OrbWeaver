---
kind: bug
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: tooling
lane: wt/agent-a880ecc8557247461
plan: unwired-code
---

# A testkit top-level export of a unit's result marks the unit testkit-only, not dead

## What

A testkit top-level export const x = unit() leaves unit reported dead rather than testkit-only in the unwired graph.

## Why

A wrong bucket sends a used testkit helper to deletion review.

## Done when

The case reports unit as testkit-only, with a red-first test in tests/tooling/unwired.

## Evidence

Filled at landing: what ran and where its output is.
