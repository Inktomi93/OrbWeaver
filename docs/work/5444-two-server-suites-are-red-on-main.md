---
kind: bug
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: server
lane: wt/agent-a7d058fb772a52417
---

# Two server suites are red on main

## What

`uncomposable-auto-offer` answers 200 where 400 is expected, and `corpus-determinism` finds `/corpus.json` changed between builds. Both fail on main without any lane change.

## Why

A red suite on main hides new regressions in the same files.

## Done when

Both suites pass on main, each fix explained by its cause.

## Evidence

Filled at landing: what ran and where its output is.
