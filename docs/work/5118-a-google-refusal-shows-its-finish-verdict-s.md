---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: D
scores: 1,1,0,0,0
area: inference
plan: model-facts
---

# A Google refusal shows its finish verdict's reason

## What

- `packages/inference/src/backends/google/refusal.ts:57` `FinishVerdict.why`: wire its reader. The refusal built for a blocking finish carries the verdict's `why` in its explanation, red-first through the Google chat path.

## Why

Every finish verdict states why it blocks, and nothing reads it, so a refused Google turn tells the user less than the table knows.

## Done when

A Google turn ending in `SAFETY` yields a refusal whose explanation holds that verdict's `why`, and the test fails with the reader removed.

## Evidence

Filled at landing: what ran and where its output is.
