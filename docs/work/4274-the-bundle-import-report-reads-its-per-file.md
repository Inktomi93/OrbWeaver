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

Wire the bundle import report (`packages/server/src/domain/import/contract/bundle.ts`): show each file's `path` and outcome `kind` to the user in the import result, so the report is auditable as its comment says. Owner ruling: wire, not delete.

## Why

The owner verdict named `st-export-model.ts` as the reader, but that file reads a different type.

## Done when

The import result view lists each file with its outcome, with a CT through the import surface and a server test through the import door; the graph reports neither row.

## Evidence

Filled at landing: what ran and where its output is.
