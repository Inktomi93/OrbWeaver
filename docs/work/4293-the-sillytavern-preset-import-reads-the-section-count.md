---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,1,1,0
area: preset
plan: unwired-code
---

# The SillyTavern preset import reads the section count its parse returns

## What

Make the SillyTavern preset import read `StImportResult.sectionCount` (`packages/contracts/src/preset/index.ts`) from its parse instead of counting sections again in `configCounts`.

## Why

Two counts of one fact can drift; the owner verdict named a reader the code does not have.

## Done when

The import reports the parse's section count with a test through the preset import door, and the graph reports no row.

## Evidence

Filled at landing: what ran and where its output is.
