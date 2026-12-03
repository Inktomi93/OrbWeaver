---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tests
lane: test-infra
plan: test-foundation
---

# Test infra review P3 bundle from the unpushed range

## What

Fix these in test infra and tooling: buddy arbitraries draw ids from the seed, not a module counter; cap `--eval-budget` below the timer limit or refuse a larger one; mask a judged pair in `stage-connection.ts` unless its model half is a known catalog id; correct the cost-boundary weight note; run the taped buddy journey in a script or CI job that sets `E2E_DEV_CLIENT`; settle whether the pinned engine rigs' model listing evicts their own lane; make `openDen` wait for the session list.

## Why

Findings from the test infra slice review of the unpushed range. None blocks.

## Done when

Each site is fixed or proved as reported, and the touched suites pass.

## Evidence

Filled at landing: what ran and where its output is.
