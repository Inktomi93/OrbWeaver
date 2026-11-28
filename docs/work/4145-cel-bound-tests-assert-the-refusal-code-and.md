---
kind: work
status: open
updated: 2026-11-28
priority: P3
challenge: D
area: kit
plan: test-foundation
---

# CEL bound tests assert the refusal code and the error cost cap is documented

## What

tests/kit/macro/expr-cost-bound.test.ts asserts the refusal message 'exceeded its cost limit' on real-clock meters, so a starved runner that trips the 250 ms deadline first gets the 'time limit' message and fails; ERROR_COST in packages/kit/src/cel/index.ts refuses an exists or all that absorbs more than about 16k per-element errors, with no note saying so.

## Why

A deadline refusal is accepted behavior, so a test that fails on it is a flake, and an undocumented cap will surprise the author of a future list-valued binding.

## Done when

The bound tests assert code cel_cost_exceeded or inject a non-advancing clock, and ERROR_COST's comment states the absorbed-error cap.

## Evidence

Filled at landing: what ran and where its output is.
