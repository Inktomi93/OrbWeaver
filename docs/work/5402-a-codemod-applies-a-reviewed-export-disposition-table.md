---
kind: tooling
status: open
updated: 2026-12-13
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: typed-enforcers
---

# A codemod applies a reviewed export disposition table

## What

Build a generic native codemod under `tooling/src/codemods/` that reads a reviewed table of delete, unexport and keep rows, in the shape `pnpm unwired` and knip produce, and applies only those rows: an unexport also removes every barrel re-export of the symbol. A row whose symbol moved, or gained a reader since the review, is refused with its reason. Predecessors: the export-rot cleanup executor removed in commit 07a2b1f776 and the production-exports applier with its workset removed in commit 821e8f8dff (read each from its commit's parent). Owner request relayed by primary.

## Why

Reviewed unwired and knip dispositions are applied by hand today, and a hand pass cannot prove a row still matches the tree it was reviewed on.

## Done when

Fixtures cover delete, unexport with a barrel re-export, keep, a moved symbol and a symbol that gained a reader (both refused); a dry run over a real reviewed table reconciles against it; the codemod skill names it.

## Evidence

Filled at landing: what ran and where its output is.
