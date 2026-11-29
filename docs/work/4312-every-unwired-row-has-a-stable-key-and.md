---
kind: tooling
status: open
updated: 2026-11-29
priority: P1
challenge: A
area: tooling
plan: unwired-code
---

# Every unwired row has a stable key and one review ledger across all scans

## What

Give every unwired scan's row a key that survives line and offset moves, keep one committed review ledger that marks each row as owned by an item, deliberate with a reason, or a scanner gap, and store each run's results by commit so two runs can be diffed.

## Why

The owner needs to mark and review each result durably. Today only the fields scan has a judged list, procedures rows are keyed by character offsets, duplicate members get an ordinal suffix, and results live in untracked files with no history.

## Done when

Inserting lines or reordering members leaves every scan's key set unchanged in a test; a renamed file's judged row reports as moved with its new key; every scan, graph and codes included, splits rows into unreviewed and each verdict; `pnpm unwired review` and a diff between two stored runs print counts by reason class.

## Evidence

Filled at landing: what ran and where its output is.
