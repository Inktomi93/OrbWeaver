---
kind: work
status: open
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,2,2,1
area: tests
plan: buddy
---

# The live scorecard's settings and rule cases have not run on today's tree

## What

After the harness and engine changes (the pinned boot, the engine lease, the owner-scoped fires event, the chat round ceiling, the bounded settings answer) only the plugin cases were re-run live. The settings-help and rule-authored-then-fired cases last ran before those changes, so the local three-of-three is stale for two of its three cases.

## Why

The scorecard is the end-to-end claim the familiar stands on. A green that predates the code it tests is the same failure mode as a verdict from a tree that no longer exists.

## Done when

The full local scorecard runs on the current tree on flash-next, every case judged on host facts, with the engine's start time unchanged across the run; the hosted side is reported with whatever its budget allows.

## Evidence

Filled at landing: what ran and where its output is.
