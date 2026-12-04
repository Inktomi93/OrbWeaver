---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 2,1,1,2,1
area: inference
plan: model-facts
---

# The parity report labels cells from whether observers exist and never compares them

## What

`parityReport` in `tests/inference-next/parity/harness.ts` sets a cell's state from the presence of observers and never runs or diffs them; there is no expected column; `differential.int.test.ts` passes `next: {}` and asserts no cell is compared, after the port landed. Run both observers, diff captured wire bodies and resolved values, and add the stated expected column. Review: `reports/code-reviewer/2026-12-04-model-facts-scaffold-parity.md` F2.

## Why

The plan makes parity a measured harness with an expected column; this one reads green with nothing compared, so the port is unverified.

## Done when

Each ported cell runs both observers and reports compared, differs or unverified; a planted divergence in the new package fails the suite; cells with a primary source assert both columns against it.

## Evidence

Filled at landing: what ran and where its output is.
