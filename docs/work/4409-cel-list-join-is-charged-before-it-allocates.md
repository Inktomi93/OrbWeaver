---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: automation
---

# CEL list join is charged before it allocates

## What

The CEL meter (`packages/kit/src/cel/index.ts:551-561`) pre-charges search and scan methods but not `list.join`, which runs natively and is charged after (`:617`), so one join can allocate hundreds of MB before the budget throws.

## Why

Rule and card expressions run in the app process; one expression can exhaust memory.

## Done when

`join` is pre-charged by its output size and refused past the budget before allocating, with a case near the bound.

## Evidence

Filled at landing: what ran and where its output is.
