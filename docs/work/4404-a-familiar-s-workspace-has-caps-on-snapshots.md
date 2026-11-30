---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# A familiar's workspace has caps on snapshots, branches and stored bytes

## What

`commitSnapshots` (`persistence/workspace.ts:95-107`) and `git branch` (`workbench history.ts:77-88`) have no per-session or per-owner count or byte cap; only one run's files are capped, so a loop committing distinct 8 MB content grows the workspace database without bound.

## Why

The workspace database can fill the disk the app's own database lives on.

## Done when

Snapshots, branches and stored blob bytes have named per-owner caps that refuse by name past them, with a case for each cap.

## Evidence

Filled at landing: what ran and where its output is.
