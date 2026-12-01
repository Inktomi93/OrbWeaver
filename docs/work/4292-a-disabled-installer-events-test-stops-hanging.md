---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,3,1,1,0
area: automation
plan: test-foundation
---

# A disabled installer events test stops hanging

## What

Find why `tests/server/domain/automation/engine/disabled-installer-events.int.test.ts` hangs to its timeout at the case near line 131 on main, quiet box or loaded, and fix the cause in the product or the test.

## Why

It hangs on main as well as on lane trees, so every run over the automation engine has no verdict on it.

## Done when

The test passes alone and in its suite on a quiet box, with the cause named in the commit.

## Evidence

Filled at landing: what ran and where its output is.
