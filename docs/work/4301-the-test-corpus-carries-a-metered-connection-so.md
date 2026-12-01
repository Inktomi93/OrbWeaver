---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,0,1,1
area: testing
plan: test-foundation
---

# The test corpus carries a metered connection so cost readouts are exercised

## What

Add a metered wire to the test corpus, a recorded provider response that reports a money cost, so cost readouts run against a non-null cost.

## Why

No corpus wire is metered, so a non-null `costUsd` is never exercised in any test, including the buddy budget readout.

## Done when

A `buddy.budget` case through the tRPC door reads a non-null `costUsd` from a corpus-recorded metered call.

## Evidence

Filled at landing: what ran and where its output is.
