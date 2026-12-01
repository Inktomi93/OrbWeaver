---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,0,0,1,1
area: kit
plan: test-foundation
---

# Kit wall-budget tests move to the CPU linear-time read before they flake

## What

Convert the kit tests that still time a linear claim against a wall budget (linear-scans, linear-trims, hidden-span-rejoin, pair-padding, paragraph-breaks, the cel evaluation bound) to `readLinearTime` in `tests/support/node/linear-time.ts`.

## Why

A wall budget fails a linear implementation under coverage or load; paragraph-breaks already reads near its budget under coverage.

## Done when

Each converted case goes red against a planted quadratic and stays green under the coverage run.

## Evidence

Filled at landing: what ran and where its output is.
