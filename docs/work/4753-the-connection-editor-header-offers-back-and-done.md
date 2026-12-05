---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: D
scores: 0,0,0,1,0
area: client
plan: model-facts
---

# The connection editor header offers Back and Done for the same action

## What

After the move to `DetailHeader`, the connection editor's Back to Connections and its Done action both call `onDone`, so one action sits under two names. Check how the other `DetailHeader` drill-ins in settings handle a save-less close, and follow that: drop Done if Back alone closes elsewhere, or give Done a distinct meaning. Source: the 4748 to 4750 lane report.

## Why

Two controls with different names and one effect make the user wonder what the second one does.

## Done when

The editor header has one control per action, matching its sibling drill-ins, with the header CT updated.

## Evidence

Filled at landing: what ran and where its output is.
