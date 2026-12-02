---
kind: work
status: open
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: server
plan: buddy
---

# The drawn-sheet insert has only its empty-list path proven

## What

`tests/server/domain/buddy/verbs/hatch-run.int.test.ts:139-144` proves the empty-list insert alone. No case drives `insertDrawnSheet` for a second pack, or for a pack after a delete, so the `max(number) + 1` allocation and its deliberate gap are never exercised.

## Why

The number is what the user reads on a drawing, and the gap on delete is the rule that keeps every later label stable. A regression to counting rows instead of taking the maximum would pass every existing case and renumber a user's drawings after one delete.

## Done when

A case inserts two packs and asserts the second takes the next number, then deletes the first and asserts the third takes the number after the second — never the hole the delete left.

## Evidence

Filled at landing: what ran and where its output is.
