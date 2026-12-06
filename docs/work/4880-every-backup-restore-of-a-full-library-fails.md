---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: B
scores: 2,2,2,1,1
area: import
---

# Every backup restore of a full library fails with too many SQL variables

## What

From the visual review of the client polish lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): restoring a backup on a clone of the owner's real library fails every time, and the user sees only the raw text "too many SQL variables". The reviewer's unconfirmed lead is the stats step in `packages/server/src/domain/import/loader/workload-drivers.ts`.

## Why

A user cannot restore their own backup, and the refusal is raw database text rather than a kind the client maps to copy.

## Done when

A restore of a library at the owner's size succeeds, with a case that seeds past the SQLite variable limit through testkit builders and goes red on the old statement; every statement built from a list chunks or uses a set-based form; a database failure during restore reaches the user as a typed kind, never raw text.

## Evidence

Filled at landing: what ran and where its output is.
