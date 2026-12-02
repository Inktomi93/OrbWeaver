---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: mutation-sweeps
plan: buddy
---

# Detection never asserts its deadline is disposed

## What

Pass a recording scheduleTimeout to detectServer and proxyModelReady and assert its cancel runs on a match, on no match and on a throw. Survivor sites: packages/inference/src/catalog/detect.ts:104:13, 105:5, 147:13, 148:5.

## Why

Four survivors remove deadline.dispose() in both finally blocks; the cancel is unobserved, so a leaked 30s timer per resolve is unproven.

## Done when

The four listed mutants are killed; each of the three paths records one cancel.

## Evidence

Filled at landing: what ran and where its output is.
