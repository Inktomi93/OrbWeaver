---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: B
area: buddy
plan: buddy
---

# A familiar's merge conflict shows each conflicted file's diff

## What

Return, or expose through a read door, each conflicted file's base, ours and theirs from `buddy.mergeUpstream`, so the Den's conflict dialog renders them with the existing `@orb/ui` diff. Today it returns and shows only the conflicted paths and three choices.

## Why

A user resolving a merge cannot see what they are choosing between.

## Done when

A seeded conflict shows each file's diff in the dialog, covered by a CT, with the read owner-only.

## Evidence

Filled at landing: what ran and where its output is.
