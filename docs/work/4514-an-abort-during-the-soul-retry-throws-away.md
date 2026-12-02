---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: server
lane: loop-polish
plan: buddy
---

# An abort during the soul retry throws away the spend it already summed

## What

`substrate/soul.ts:110` discards the usage of a `runSideTurn` attempt when the retry throws, and `verbs/hatch.ts:117-118` returns before `chargeSpend` runs, so a hatch aborted mid-retry is charged for none of what ran.

## Why

Spend that ran must be charged even when the turn fails; otherwise the workspace budget claims room the familiar no longer has, and the next turn is refused or overrun against a number that was never true.

## Done when

Every attempt's usage is summed and charged on the failure path; a case aborts the second attempt and asserts the ledger holds the first attempt's spend.

## Evidence

Filled at landing: what ran and where its output is.
