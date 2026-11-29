---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: db
lane: claude-b
plan: unwired-code
---

# The house SQLite driver keeps libSQL's error shapes and tests its guard paths

## What

From the node:sqlite review: a bigint past int64 throws TypeError, vector function errors are plain Error, a 4n+1-byte blob is refused, three tooling files open node:sqlite directly against the Spine ADOPT line, and mutation leaves the isTransaction guard, the failed-ROLLBACK SuppressedError path and the closed-handle check untested (packages/db/src/client).

## Why

A driver nobody tests at its guard paths regresses silently; the Spine line must match the tree.

## Done when

Errors carry the house refusal shapes, the Spine line or the three tooling files are brought into agreement, and each named guard path has a test that a mutation turns red.

## Evidence

Filled at landing: what ran and where its output is.
