---
kind: bug
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: preset
plan: unwired-code
---

# The preset import dialog names refused scripts or the wire carries a count

## What

Resolve `refusedScriptSchema.name` and `reason` (`packages/contracts/src/preset/portability.ts`): the preset import dialog reads only the list length; list each refused script by name and reason, or send a count.

## Why

The owner verdict named the dialog and the server destructure as readers; neither reads the members by name.

## Done when

The dialog lists refused scripts with a CT, or the wire carries a count, and the graph reports neither row.

## Evidence

Filled at landing: what ran and where its output is.
