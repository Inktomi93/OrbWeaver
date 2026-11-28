---
kind: bug
status: open
updated: 2026-11-28
priority: P2
challenge: B
area: tooling
plan: unwired-code
---

# The graph verb matches judged rows, and closed-item judged rows are pruned

## What

On the merged tool, pnpm unwired graph --files=packages/contracts/ reports 111 stale judged rows and 0 judged rows; before the stale check it reported 224 stale and 0 judged and exited 0. The key formats agree, so graph may not report what the fields scan reports, which would make every judged row look stale. Separately, judged-fields.ts keeps rows citing items 3780, 3786, 3787, 3791, 3795 and 3802, which are now closed. runGraphScan's judgedExit makes every scoped graph run exit 1 until this is settled.

## Why

Pruning on a matching bug deletes live owner judgments, and a scoped graph run that always exits 1 hides real failures.

## Done when

A test shows the graph verb applies a judged row to a row it reports; the stale set is re-derived on a whole-tree run and each row is either matched or pruned with the reason; rows citing closed items are pruned; a scoped graph run on a clean tree exits 0.

## Evidence

Filled at landing: what ran and where its output is.
