---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: tail-polish
plan: buddy
---

# The live plugin case can time out with its build still alive

## What

The scorecard's plugin-build case on the hosted model this round ended with the build **still alive at the 300s cap** in `noticeAfterBuild` (`tests/e2e/live-buddy.spec.ts:256`), and the transcript did not survive, so the report has a fact and no cause. The same case passed 42.1s on the prior run, which is why the scorecard read 3/3 there and 2/3 now.

A live case that fails by cap on a build that has not stopped is indistinguishable from a model that failed, which is the one thing the live suite's host-fact rule exists to prevent.

## Why

The scorecard is only useful if a red means the model did not do the thing. A cap on a live build turns a slow build into a model score, and the next reader will believe it.

## Done when

The case either waits for the build's own end with a budget proportional to the build's cap, or reports a distinct 'still running at the budget' outcome that is not a model verdict; a run that hits it says so by name.

## Evidence

Filled at landing: what ran and where its output is.
