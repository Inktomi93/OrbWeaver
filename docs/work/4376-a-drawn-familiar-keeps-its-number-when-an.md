---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,1,1,1
area: buddy
plan: buddy
---

# A drawn familiar keeps its number when an earlier drawing is deleted

## What

Drawn-pet numbers count the user's tagged imagery rows, and deleting a drawing's image deletes its provenance row, so every later drawing is renumbered.

## Why

A user who deletes an old drawing sees the names of the others change under them.

## Done when

Deleting an earlier drawing leaves the numbers of the others unchanged; a red-first server case covers it.

## Evidence

Filled at landing: what ran and where its output is.
