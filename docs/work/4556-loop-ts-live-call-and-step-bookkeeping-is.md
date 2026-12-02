---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: mutation-followup-2
plan: buddy
---

# loop.ts live call and step bookkeeping is unasserted

## What

Add cases for the seen/ran/stepSeen pushes, the last assistant step, the answered tool-call set, and the stored-output default. Survivor sites: packages/server/src/domain/buddy/verbs/loop.ts:319:23, 319:69, 330:52, 360:11, 372:53, 377:28, 377:42, 377:121, 651:15, 699:15, 704:5, 941:17, 945:21, 945:67.

## Why

Fourteen survivors: the live report's arrays and counters can be emptied, pushed less, or initialized with a bogus entry without a red, so what the Den's tail shows is not pinned.

## Done when

The fourteen listed mutants are killed.

## Evidence

Filled at landing: what ran and where its output is.
