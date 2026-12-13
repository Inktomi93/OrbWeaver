---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,1,1,1,1
area: stats
plan: stats-and-spend
---

# A character delete with no leaving room carries the canon guard

## What

A character delete that leaves no room carries no canon guard, so a room that starts during that delete never has its canon taken out of the spend rollups. The gap predates plan 23. The cb-p23-splits lane found it during the 5188 rework.

## Why

That room's spend can stay counted against a character that no longer exists.

## Done when

A character delete always runs under the canon guard, and a case that starts a room during the delete shows the room's canon taken out of the rollups.

## Evidence

Filled at landing: what ran and where its output is.
