---
kind: bug
status: open
updated: 2026-12-08
priority: P1
challenge: C
scores: 1,1,1,1,1
area: preset
---

# The preset deck's effort and reasoning-display pickers can return to the model default

## What

Give the Effort and Reasoning display selects in `packages/client/src/features/preset/components/params-deck.tsx` an item that clears the stored value, as Quality's "Don't use quality" does. Evidence: `reports/ux-reviewer/2026-12-08-effort-clamp-and-display.md`, F2.

## Why

Once a value is picked, neither select can go back to "Model default", so a user who tries a level or hides reasoning cannot undo it.

## Done when

A CT picks a value in each select, then picks the clearing item, and the stored preset holds no value for that knob.

## Evidence

Filled at landing: what ran and where its output is.
