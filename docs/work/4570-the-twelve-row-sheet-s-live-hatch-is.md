---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: buddy
lane: live-rerun
plan: buddy
---

# The twelve-row sheet's live hatch is unproven

## What

4393 landed the structural half: `BUDDY_OWN_SHEET_ROWS` is twelve rows with sleeping, eating and sitting, the grid and size check follow, the Den plays each pose from its own row, migration 0044 widens `buddy_hatch_rows_row_check`, and the corpus fixture is republished.

Its Done-when also asks for a live hatch on an image model yielding a sheet in the Cozy pixel style — and that was never run. The lane was blocked by the owed migration; the migration now exists, so the live proof is possible and missing.

## Why

The structural tests prove the plumbing accepts twelve rows; they cannot prove an image model draws a sleeping familiar that matches the bundled pets. That is the difference between a sheet that loads and a sheet that looks right.

## Done when

A live hatch on an image model (stage band, operator key) produces a twelve-row sheet, the sheet is attached to the report with its run slot, and the familiar visibly sleeps, eats and sits in the Den from it.

## Evidence

Filled at landing: what ran and where its output is.
