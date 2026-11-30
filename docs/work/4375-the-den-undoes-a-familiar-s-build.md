---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: buddy
plan: buddy
---

# The Den undoes a familiar's build

## What

A familiar's session already keeps a snapshot per build, but the router has no restore verb and the Den offers no way back. Add an undo that returns the session's workspace to the snapshot before a chosen build, as a new snapshot so history is kept.

## Why

A build that went wrong should be one tap to undo, not a fork or a hand repair.

## Done when

From the Den, undoing a build restores the workspace to its state before that build as a new snapshot, owner-scoped, with red-first server and component cases.

## Evidence

Filled at landing: what ran and where its output is.
