---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: D
area: buddy
plan: buddy
---

# A refused familiar compaction counts toward the workspace limit

## What

When a familiar's compaction is refused after its retry, the spend reaches the money ledger but no session entry records its tokens, so the workspace token count misses them.

## Why

The workspace limit is the runaway guard; tokens it never sees let a session spend past it.

## Done when

A refused compaction's tokens count toward the workspace limit; a red-first loop case proves it.

## Evidence

Filled at landing: what ran and where its output is.
