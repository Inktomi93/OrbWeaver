---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,3,2,2
area: server
lane: workbench-fixes
plan: buddy
---

# A log write that throws loses a finished run's work

## What

`packages/workbench/src/run.ts:266,274` awaits the output-log port's `previous` and `record` (a DB write) inside the run's settle path. A throw from either rejects the run **after** the changes are authorized, so the caller's closing commit (`run-workbench.ts:184`) never runs — the run finished, the work was approved, and the snapshot is never committed.

## Why

The log is observability; losing it must never cost the work it describes. This is the one failure where the person sees a finished build and the workspace disagrees.

## Done when

A failing log port cannot skip the closing commit: the run records the log fault (a warning, or a named refusal) and still commits what it finished, and a case injects a throwing `previous`/`record` and asserts the snapshot is committed and the fault is reported.

## Evidence

Filled at landing: what ran and where its output is.
