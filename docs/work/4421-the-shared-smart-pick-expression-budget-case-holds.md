---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: D
scores: 0,1,0,1,0
area: chat
plan: test-foundation
---

# The shared Smart pick expression budget case holds on a slow runner

## What

test "three cards' expressions in one Smart pick share one budget" in `tests/server/domain/chat/verbs/smart-pick-expr-bound.int.test.ts` failed on GitHub CI with every card's expression refused (`aria: ` instead of `aria: 350`); it passes locally. The first card's 350-element expression appears to cross a time bound on a slower runner, not the cost meter the case pins.

## Why

A runner-speed red on main blocks the release gate and hides the budget behaviour the case is meant to prove.

## Done when

The case pins the cost meter alone, independent of runner speed, and stays green on a CI run.

## Evidence

Filled at landing: what ran and where its output is.
