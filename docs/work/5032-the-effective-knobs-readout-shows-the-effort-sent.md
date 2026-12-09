---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
plan: model-facts
---

# The effective-knobs readout shows the effort sent beside a thinking budget

## What

On a model that takes an effort beside its budget (`budgetEffortLevels`, the Opus 4.5 row in `packages/inference/src/capability/sources/curated/anthropic.ts`), show the effort the turn sends in the effective-knobs readout when the user sets a thinking budget. The effort control itself already shows: the Opus 4.5 and 4.6 rows are adaptive with listed effort levels, and the control appears wherever levels are listed (`effortLevelsFor` in `packages/client/src/features/preset/lib/capability-panel-model.ts`). First check the readout on a budget turn; if it already shows the effort, close this item as not reproducing.

## Why

A budget turn on Opus 4.5 sends an effort the user may not see named anywhere.

## Done when

A CT shows the sent effort in the readout on an Opus 4.5 budget turn, proved red first, or the item is closed with the readout shown already naming it.

## Evidence

Filled at landing: what ran and where its output is.
