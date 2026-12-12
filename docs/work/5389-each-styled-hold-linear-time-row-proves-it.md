---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,0
area: testing
plan: test-foundation
---

# Each styled-hold linear-time row proves it fails on a quadratic scan

## What

The `readLinearTime` growth table in `tests/kit/content/styled-hold.test.ts` holds shapes whose linear-growth claim has been shown to turn red under a planted quadratic scan for only one row; the three unclosed-opener rows have no such proof.

## Why

A growth check that never went red under a quadratic implementation may pass on one, which leaves the hold open to a slow message.

## Done when

Each row in the growth table turns red under a planted quadratic variant of the scan it covers, recorded in the change that adds the plant, and passes on the shipped scan.

## Evidence

Filled at landing: what ran and where its output is.
