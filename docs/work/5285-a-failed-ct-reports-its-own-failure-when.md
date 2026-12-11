---
kind: tooling
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tests
---

# A failed CT reports its own failure when the reply plan disposal also fails

## What

When a CT fails and its finite reply plan's disposal then fails too, the run reports only the `SuppressedError` from disposal and hides the test's own failure. Make the testkit's reply-plan disposal surface the original error first, with the disposal error beside it.

## Why

A hidden first failure sends the reader after the wrong cause. From the cn8 lane report (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

A CT that fails and then fails disposal shows the test's own assertion as the headline, proven by a testkit test that plants both.

## Evidence

Filled at landing: what ran and where its output is.
