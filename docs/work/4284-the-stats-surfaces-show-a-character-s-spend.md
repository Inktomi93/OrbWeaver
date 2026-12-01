---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,1,1,2,0
area: stats
plan: unwired-code
---

# The stats surfaces show a character's spend

## What

Restore `CharacterEconomics.costUsd` in the stats messages economics, the selected cost samples and the discovery economics insights, as they were before the graph-driven deletion, and show it beside model spend.

## Why

The 4176 owner row kept this field to show it; a graph-driven commit deleted it.

## Done when

A character's spend shows in the stats surface, with a red-first server test and a CT that reads it.

## Evidence

Filled at landing: what ran and where its output is.
