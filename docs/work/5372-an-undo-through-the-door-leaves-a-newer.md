---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: connection
plan: inference-flow
---

# An undo through the door leaves a newer write in place

## What

The binding undo restores a refused write's previous value, but no door case proves that a newer write landed between the refusal and the undo survives it. Add that case through the door, and fix the undo if it reverts the newer write. Source: `reports/lanes/2026-12-12-cs27-seams.md` drafts and 5319.

## Why

An undo that reverts a newer write loses the user's later change.

## Done when

A door case writes, is refused, writes again, then undoes, and the newer write remains.

## Evidence

Filled at landing: what ran and where its output is.
