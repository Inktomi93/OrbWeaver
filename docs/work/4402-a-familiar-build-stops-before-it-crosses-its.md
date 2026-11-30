---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# A familiar build stops before it crosses its token limit

## What

`runStep` compacts (`loop.ts:343`) before any limit check, and the pre-step stop predicts from the last step's usage only (`loop.ts:485-496`), so the final reply after the last gated call and backend tool results overshoot the workspace limit by about a step.

## Why

The limit is the user's spend promise; D364 says the stop comes before a step would cross it.

## Done when

Compaction and every step are checked against the limit with the stored tool output counted, and a case shows a build stops at or under its limit.

## Evidence

Filled at landing: what ran and where its output is.
