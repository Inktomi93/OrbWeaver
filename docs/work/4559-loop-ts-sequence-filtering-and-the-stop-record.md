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

# loop.ts sequence filtering and the stop record survive mutation

## What

Add cases for entries after startSeq, the ending object, the react event/label, and the memory extraction schedule. Survivor sites: packages/server/src/domain/buddy/verbs/loop.ts:965:9, 965:62, 965:73 (four mutants), 970:22, 974:7, 1180:130, 1211:7, 1211:33, 1212:20, 1213:49 (three mutants).

## Why

Fifteen survivors: the > / >= boundary on startSeq, the ending record, the warning-vs-capped react event, and the scheduled extraction can all change without a red, so a resumed build reads the wrong entries and the stop event is mislabelled.

## Done when

The fifteen listed mutants are killed.

## Evidence

Filled at landing: what ran and where its output is.
