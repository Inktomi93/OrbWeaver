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

# stack suites drive the stack tool through its index

## What

Same move for tooling/src/stack: 23 depcruise:tools edges and 2 knip:tools rows at d175e26040. The prod-named ops files stay owner-gated; a suite that needs one names the gap instead.

## Why

Spine-Testing §9 tooling scope (5469).

## Done when

No depcruise:tools edge into tooling/src/stack and no knip:tools row under it; the stack suites pass.

## Evidence

Filled at landing: what ran and where its output is.
