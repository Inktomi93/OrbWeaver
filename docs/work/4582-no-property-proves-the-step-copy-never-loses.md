---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,2
area: tests
lane: properties
plan: buddy
---

# No property proves the step copy never loses or misorders an exchange

## What

`visibleEntries`, `carriedEntries`, `sendCopy` and `trimmed` are pure over an entry sequence, and their cases each walk one shape. Nothing proves, for an arbitrary sequence, that the copy keeps the newest step's calls adjacent to their results, never emits a tool result without its call, and keeps exactly the entries after the newest compaction.

## Why

4463's reused call id and 4512's reordered ask were both found by hand in this exact area; the ordering rules are the ones a combinatorial harness would have caught for free.

## Done when

A property over an arbitrary entry list asserts the adjacency and no-orphan-result rules for both carry settings, with a planted misordering shown red.

## Evidence

Filled at landing: what ran and where its output is.
