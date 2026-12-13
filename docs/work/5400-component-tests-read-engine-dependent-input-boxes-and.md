---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: D
scores: 1,0,0,1,0
area: tests
---

# Component tests read engine-dependent input boxes and a self-derived floor

## What

Chromium 160 made an input's `clientWidth` its content box. `tests/client/features/app-shell/surfaces/app-shell-topbar.ct.tsx` (the 390-px rename check) and `platform-replay-placeholder.suite.ct.tsx` still read `clientWidth`; the second subtracts the padding again, twice on Chromium. The rename-floor case in the topbar CT compares the field to its own computed min-width, which reads 0 and passes when the floor rule is deleted.

## Why

A case whose measure changes with the browser, or whose expectation comes from its subject, stays green when the product breaks.

## Done when

Both read an engine-independent box, the rename-floor expectation comes from the title-floor token through `titleFloor`, and each is shown red against a removed floor rule.

## Evidence

Filled at landing: what ran and where its output is.
