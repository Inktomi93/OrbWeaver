---
kind: tooling
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,2,0,1,2
area: tooling
plan: unwired-code
---

# Run the whole-suite coverage merge and judge its unexecuted code

## What

The first pnpm unwired coverage report covers packages/kit under its own Node suite only, so kit code the server and client suites run (theme-derivation, the macro registry) reads unexecuted; the kind tag gives functions no cue (nearly every function is 'other') and branches mostly 'fallback'.

## Why

Code nothing executes is only visible from the merged Node, CT and e2e run, and a kind tag that sorts nothing does not steer review.

## Done when

A merged run over all suites lands its report, function kinds gain cues that sort them (an exported unit no suite calls, a registry entry no run selects), the orchestrator judges the report, and each finding is boarded under its owning plan.

## Evidence

Filled at landing: what ran and where its output is.
