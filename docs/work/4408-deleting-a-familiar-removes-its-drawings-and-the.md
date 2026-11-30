---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: D
area: buddy
plan: buddy
---

# Deleting a familiar removes its drawings and the sweep finds memory-only owners

## What

`buddy_drawn_sheets` rows key on the human and survive a familiar delete (`db/src/schema/buddy.ts:198-211`), and `selectWorkspaceOwners` (`persistence/workspace.ts:393`) never finds an owner holding only memories.

## Why

D362 promises a deleted familiar leaves no footprint.

## Done when

Delete purges the drawn sheets, the orphan sweep finds memory-only owners, each with a case.

## Evidence

Filled at landing: what ran and where its output is.
