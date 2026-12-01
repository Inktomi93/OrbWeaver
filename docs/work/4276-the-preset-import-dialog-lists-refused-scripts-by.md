---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,1,1,2,0
area: preset
plan: unwired-code
---

# The preset import dialog lists refused scripts by name and reason

## What

Wire `refusedScriptSchema.name` and `reason` (`packages/contracts/src/preset/portability.ts`): the preset import dialog lists each refused regex script by name with its reason. Owner ruling: wire, not delete.

## Why

The owner verdict named the dialog and the server destructure as readers; neither reads the members by name.

## Done when

The dialog lists refused scripts by name and reason, with a CT that imports a preset carrying a refused script; the graph reports neither row.

## Evidence

Filled at landing: what ran and where its output is.
