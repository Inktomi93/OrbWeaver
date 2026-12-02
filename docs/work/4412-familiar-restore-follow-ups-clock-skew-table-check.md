---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: SS
scores: 2,2,2,1,2
override: SS
area: buddy
lane: buddy-persistence
plan: buddy
---

# Familiar restore follow-ups: clock skew, table-check refusals, remaining caps and hatch runs after delete

## What

From the restore hardening: a backup from a box whose clock runs ahead is refused until this clock catches up; a table-check mismatch surfaces as a raw failed-query message in the import report; drawn sheets and other arrays still fan out unbounded and export does not share the restore caps; whether hatch runs survive a familiar delete is unruled. The cb-restore report lists each.

## Why

Each is a rough edge on an untrusted-file path the user reaches from Backup and Restore.

## Done when

Stamps allow a named clock-skew tolerance, a check mismatch is refused by name, every array has a cap shared with export, and hatch runs on delete are ruled and done, each with a case.

## Evidence

Filled at landing: what ran and where its output is.
