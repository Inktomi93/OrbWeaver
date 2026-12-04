---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 1,1,2,2,1
area: docs
plan: model-facts
---

# The plan is 99 KB against a 48 KiB cap, so the doc check is red and the barrier blocks

## What

`packages/../docs/plans/model-facts/design.md` is 99081 bytes and the governed-doc check refuses a plan over 48 KiB (`tests/tooling/doc/ops/check.int.test.ts`, run as `pnpm test:tools`). The same check also required two sections the document lacked, `## Shape` and `## Coupled sites`, both now present. The size is not padding: it carries the tree, the dependency stock-take, the SDK surface, the record's type, the axis rigor table, the seam tables, the work order, the test plan and the rejected list.

## Why

A red doc check is a red barrier, and the barrier is what stands between a merge train and a push. Cutting the plan to fit by deleting decisions loses the thing it exists for; splitting it into a design and its evidence keeps both and makes each readable on its own.

## Done when

The design file is under the cap and carries the goal, vocabulary, shape, decisions, the record's shape, the work order, stored data, coupled sites, rejected and the test plan; the evidence it cites lives in sibling documents under the same plan directory, linked from the design in one place each; `pnpm test:tools tests/tooling/doc/ops/check.int.test.ts` passes; and no decision, measurement or rejected alternative is lost in the move.

## Evidence

Filled at landing: what ran and where its output is.
