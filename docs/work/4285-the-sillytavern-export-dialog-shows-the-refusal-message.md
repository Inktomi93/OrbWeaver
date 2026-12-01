---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,1,1,2,0
area: export
plan: unwired-code
---

# The SillyTavern export dialog shows the refusal message

## What

Restore `stExportRefusalSchema.error` and read it in the client export preview (`packages/client/src/data/st-export-preview.ts`) so the dialog shows why the export was refused.

## Why

The 4176 owner row kept the refusal body to show it; a graph-driven commit deleted it.

## Done when

A refused SillyTavern export shows its message in the dialog, with a CT that plants a refusal.

## Evidence

Filled at landing: what ran and where its output is.
