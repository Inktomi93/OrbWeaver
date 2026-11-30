---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# The familiar's workspace-write grant holds for bash and the run commit

## What

The `workspace-write` grant gates the write, edit and git tools but not bash: a bash script writes files in the workspace, and the end-of-run commit in `run-workbench.ts` commits them with no grant check.

## Why

A user who withheld workspace-write still gets the familiar's file changes saved, so the grant does not mean what the settings screen says.

## Done when

A familiar without workspace-write whose bash script writes a file leaves the session's files unchanged and is told why; with the grant the same script commits; red-first through the composed root.

## Evidence

Filled at landing: what ran and where its output is.
