---
kind: bug
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,1
area: import
plan: model-facts
---

# The bundle route refuses a backup newer than this build

## What

From the backup-restore lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the zip and folder doors refuse a backup whose format file names a newer version, but a bundle posted straight to the bundle route skips both doors and is imported; the "two folders deep" case in `tests/server/domain/import/persistence/import-profile-zip.int.test.ts` times out alone near its budget.

## Why

A newer backup read by an older build can import a shape it does not understand.

## Done when

The bundle route reads the format file through the same verdict as the doors and refuses a newer version, with a case; the slow case is tagged slow or made faster.

## Evidence

Filled at landing: what ran and where its output is.
