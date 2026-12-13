---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
---

# Near-budget chat suites time out under parallel load

## What

memory-strikes-delete, the chat-late-join case for a seat that holds no chair, the core-retrieval rows, the authority-boundary-rows memory ports, the co-participant-render-floor disabled-owner case and the buddy loop tools case each run close to the 5 s `testTimeout`: they time out in a large parallel run and pass alone, equally slow on main.

## Why

Cases near the budget flake full suites under box load, and each flake costs a solo rerun before a merge.

## Done when

Each case runs under budget with margin, or carries the `slow` tag from `tooling/src/floor/testing/test-tags.ts` with a measured runtime.

## Evidence

Filled at landing: what ran and where its output is.
