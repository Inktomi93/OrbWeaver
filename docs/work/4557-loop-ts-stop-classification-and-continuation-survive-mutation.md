---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: mutation-followup-2
plan: buddy
---

# loop.ts stop classification and continuation survive mutation

## What

Add cases for the capped, truncated, step-limit and failed-checks stops, an aborted ask_user, the unavailable-code rethrow, and diedAsking. Survivor sites: packages/server/src/domain/buddy/verbs/loop.ts:438:57, 440:52, 624:34, 630:28, 711:25, 717:25, 728:65, 733:10, 733:44, 733:55, 751:18, 771:10 (two mutants), 786:9, 786:33, 903:7, 903:28, 906:10, 1043:12, 1073:70, 1080:10.

## Why

Twenty-two survivors in the code that decides whether a build ends and why; the suites do not separate the stop kinds or the off-by-one at the failed-checks and step limits.

## Done when

The twenty-two listed mutants are killed.

## Evidence

Filled at landing: what ran and where its output is.
