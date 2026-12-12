---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 2,2,1,2,1
area: tests
plan: test-foundation
---

# A test that cannot fail on its guard is caught by its fixture shape

## What

Four tests this week passed against a removed guard because their fixture made the guarded case impossible: a frozen injected clock under an `updatedAt` guard (cs31 review), a pre-warmed model under a load-priority change (iw24 leg 3 review), fake capability facts that gave Sonnet 4 adaptive reasoning (rb30), and translator cases a door already covered (iw24 review). Decide which of these a check can catch (for example a fixture override of a curated model fact refused unless the case names why, or a door case that asserts on a clock-derived field with a clock that never advances) and build those; record the rest as review-checklist lines in `tests/support/README.md`.

## Why

A test that cannot fail reads as proof; each of these was found only by a reviewer planting the break.

## Done when

Each catchable shape has a check with a red fixture, and the uncatchable ones are authoring-checklist lines.

## Evidence

Filled at landing: what ran and where its output is.
