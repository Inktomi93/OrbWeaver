---
kind: bug
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: import
plan: unwired-code
---

# The bundle import report reads its per-file paths or drops them

## What

Resolve `BundleImportFileOutcome.path` and the ok option's `kind` (`packages/server/src/domain/import/contract/bundle.ts`): the outcomes reach only `tally` and `settleBundle`; give the operator-auditable report a reader or drop the fields.

## Why

The owner verdict named `st-export-model.ts` as the reader, but that file reads a different type.

## Done when

A production reader shows the per-file outcome with a test, or the fields are gone, and the graph reports neither row.

## Evidence

Filled at landing: what ran and where its output is.
