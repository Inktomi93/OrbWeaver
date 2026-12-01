---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,1,1,2,0
area: import
plan: unwired-code
---

# The import preview shows each item's source path

## What

Wire `importSourceSchema.path` (`packages/contracts/src/import/preview.ts`): the import preview shows each item's source path. Owner ruling: wire, not delete.

## Why

The owner verdict named `import-preview-summary.tsx`, which reads a skip's source, a different schema.

## Done when

The preview shows each item's source path, with a CT; the graph reports no row.

## Evidence

Filled at landing: what ran and where its output is.
