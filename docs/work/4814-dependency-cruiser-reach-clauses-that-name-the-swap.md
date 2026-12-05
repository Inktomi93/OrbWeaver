---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,1,1,1
area: tooling
plan: model-facts
---

# Dependency-cruiser reach clauses that name the swap are deleted or restated

## What

Several reach clauses in `.dependency-cruiser.ts` (the sibling-route, record and explain test reaches) still say they hold until the swap, and some door forwards the alias audit classed for plan step two remain. The swap has landed, so each clause is either deleted, because its test now reaches through a door, or restated with its standing reason. Source: `reports/lanes/2026-12-05-inference-sdk-binding-and-twins.md`.

## Why

Decision 15 of `docs/plans/model-facts/design.md` says a row the build needed after the swap means the swap was incomplete.

## Done when

No `.dependency-cruiser.ts` comment names the swap; every remaining inference reach clause states a standing reason; `pnpm depcruise` passes.

## Evidence

Filled at landing: what ran and where its output is.
