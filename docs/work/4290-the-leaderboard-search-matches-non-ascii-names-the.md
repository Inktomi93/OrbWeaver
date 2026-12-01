---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,1,1,0
area: stats
plan: unwired-code
---

# The leaderboard search matches non-ASCII names the way the list does

## What

Replace the SQL `lower(name) LIKE` match in the stats leaderboard search (`packages/server/src/domain/stats/persistence/rollups.ts`) with a match that folds non-ASCII capitals the same way the character list does.

## Why

SQLite `lower()` folds only ASCII, so a search for "élodie" misses "Élodie".

## Done when

A search with a non-ASCII capital finds its character, with a red-first test through the stats door.

## Evidence

Filled at landing: what ran and where its output is.
