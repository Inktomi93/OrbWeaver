---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: D
scores: 1,0,0,1,0
area: import
plan: model-facts
---

# Restore cases export populated sections, and the near-budget import suites run inside their budget

## What

From the backup-restore review (deja:46c4a72e-b143-4127-90fd-269d7193fc55): most of the single-section restore cases export only `assets/`, so a populated chats or themes export is not exercised; `tests/server/domain/import/persistence/import-profile-zip.int.test.ts` times out under load near its budget.

## Why

A restore case over an empty section proves the door, not the section's import.

## Done when

Each section case exports a populated library through testkit builders; the near-budget suite is tagged slow or made faster.

## Evidence

Filled at landing: what ran and where its output is.
