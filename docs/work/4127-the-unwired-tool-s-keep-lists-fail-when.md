---
kind: tooling
status: open
updated: 2026-11-28
priority: P3
challenge: B
area: tooling
plan: unwired-code
---

# The unwired tool's keep lists fail when they go stale and deliberate.ts drops TS6

## What

The same review found deliberate-stale exits 0 with stale rows, the judged-list check reports but never fails, excusedNothing almost never runs because it needs all nine consumer reports, the distinct-lookalikes registry is checked only for existence, and deliberate.ts imports TS6 although the ruling keeps the ports census as the one TS6 module.

## Why

A keep list that never fails keeps a dead excuse alive and hides a real finding.

## Done when

Stale deliberate, judged and look-alike rows fail their check with the row named; excusedNothing runs on the reports a run has; deliberate.ts runs on the TS7 program; red-first cases for each.

## Evidence

Filled at landing: what ran and where its output is.
