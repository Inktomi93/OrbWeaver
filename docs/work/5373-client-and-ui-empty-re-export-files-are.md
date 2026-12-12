---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: D
scores: 1,0,0,0,1
area: client
plan: typed-enforcers
---

# Client and ui empty re-export files are deleted

## What

cs27 found barrel files under `packages/client/src` and `packages/ui/src` that re-export nothing. Delete them and repoint any importer; list them from `reports/lanes/2026-12-12-cs27-seams.md` drafts.

## Why

An empty re-export is a door with nothing behind it.

## Done when

No empty re-export file remains under those trees and knip and depcruise pass.

## Evidence

Filled at landing: what ran and where its output is.
