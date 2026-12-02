---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: tests
lane: step-ceiling
plan: buddy
---

# No server test ever reaches the build's step ceiling

## What

`LOOP_STEPS_MAX` (`packages/server/src/domain/buddy/contract/loop.ts:151`) ends a build at `step-limit`, and the audit found no server test that reaches it: the scan returned nothing, with `BUDDY_FAILED_CHECKS_MAX` as its positive control (five files).

## Why

The step ceiling is the bound that keeps a looping model from spending forever, and the ending a person sees when it fires is untested. A regression to an uncapped loop would pass every suite.

## Done when

A case drives a model past `LOOP_STEPS_MAX` and asserts the build ends `step-limit` with its notice, and that the record holds exactly the ceiling's steps.

## Evidence

Filled at landing: what ran and where its output is.
