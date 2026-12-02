---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: server
lane: buddy-data-fixes
plan: buddy
---

# The memory-call claim is stronger than the check that proves it

## What

`packages/server/src/primitives/serde/buddy/index.ts:458-459` and `packages/server/src/domain/buddy/substrate/portability.ts:131` state a memory-call rule the parser does not fully enforce, and `tests/server/primitives/serde/buddy/buddy-part-bounds.contract.test.ts:296` asserts only the bound.

## Why

A rule stated in a header and tested by a bound reads as proven; a backup that carries a memory call the claim says cannot exist restores into a state the code never expected.

## Done when

The check enforces what the claim says (or the claim is narrowed to the bound), and a case plants a memory call outside the rule and asserts the refusal.

## Evidence

Filled at landing: what ran and where its output is.
