---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: test-foundation
---

# ui-audit suites drive the ui-audit tool through its index

## What

Same move for tooling/src/ui-audit: 46 depcruise:tools edges (all from tests/tooling/ui-audit) and 10 knip:tools rows at d175e26040.

## Why

Spine-Testing §9 tooling scope (5469).

## Done when

No depcruise:tools edge into tooling/src/ui-audit and no knip:tools row under it; the ui-audit suites pass.

## Evidence

Filled at landing: what ran and where its output is.
