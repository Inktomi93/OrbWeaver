---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
---

# A mutation run on a contracts file exits green having tested nothing

## What

`pnpm test:mutation` on a file under `packages/contracts/` exits 0 with no mutants tested, which reads as a pass. Make a run that tests no mutant exit non-zero with the reason. Source: `reports/code-reviewer/2026-12-04-model-facts-train-4.md`.

## Why

A green that measured nothing is a false verdict a lane will quote.

## Done when

A mutation run that tests no mutant fails naming why, with a case.

## Evidence

Filled at landing: what ran and where its output is.
