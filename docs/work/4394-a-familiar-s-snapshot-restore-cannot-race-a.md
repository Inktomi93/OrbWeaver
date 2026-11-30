---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# A familiar's snapshot restore cannot race a build that starts beside it

## What

`restoreSnapshot` (`packages/server/src/domain/buddy/verbs/history.ts:96-110`) checks for a live run, awaits three reads, then `commitSnapshots` moves the branch head with no lock and no expected-head guard, so a build started in that gap and the restore overwrite or orphan each other's snapshot.

## Why

Restore is how a user undoes a build; a race that loses either the build or the restore breaks the promise that history keeps every state.

## Done when

A restore and a build start serialize on the session, or the head write refuses a moved head, and a red-first case starting a build between the check and the write proves no snapshot is lost.

## Evidence

Filled at landing: what ran and where its output is.
