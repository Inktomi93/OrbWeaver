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

# The refusal result's stdout/exit pair is unasserted

## What

Add a hostResult (or door) case asserting { stdout: "", exitCode: HOST_REFUSED_EXIT } beside the refusal text. Survivor site: packages/workbench/src/host-result.ts:48:20.

## Why

The no-coverage default stdout is never asserted; only hostRefusalText is unit-tested, so the result row a refused host command returns is unproven.

## Done when

The mutant at 48:20 is killed.

## Evidence

Filled at landing: what ran and where its output is.
