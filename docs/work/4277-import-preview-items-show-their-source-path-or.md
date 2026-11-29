---
kind: bug
status: open
updated: 2026-11-29
priority: P3
challenge: D
area: import
plan: unwired-code
---

# Import preview items show their source path or drop it

## What

Resolve `importSourceSchema.path` (`packages/contracts/src/import/preview.ts`): the preview reads an item source only for `profile`; show the path in the preview or drop it.

## Why

The owner verdict named `import-preview-summary.tsx`, which reads a skip's source, a different schema.

## Done when

The preview shows the path with a CT, or the member is gone, and the graph reports no row.

## Evidence

Filled at landing: what ran and where its output is.
