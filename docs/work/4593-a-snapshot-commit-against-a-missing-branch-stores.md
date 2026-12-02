---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,2
area: server
lane: buddy-data-fixes
plan: buddy
---

# A snapshot commit against a missing branch stores unreferenced rows

## What

`packages/server/src/domain/buddy/substrate/workspace.ts:197-230` guards a moved head with an update that affects 0 rows when the branch is gone, then inserts the snapshot regardless, so the rows land unreferenced; and `verbs/sessions.ts:112-117` deletes a branch without stopping a live run that may still commit to it.

## Why

Unreferenced snapshots are storage nothing can restore and nothing ever collects, and the delete-then-commit race is how an orphan is made in the first place.

## Done when

A commit whose branch is gone is refused by name (or the branch delete waits for the run), a snapshot is never inserted without its branch, and a case deletes a branch mid-run and asserts the refusal rather than an orphan.

## Evidence

Filled at landing: what ran and where its output is.
