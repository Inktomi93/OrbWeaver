---
kind: tooling
status: open
updated: 2026-12-09
priority: P3
challenge: D
scores: 1,0,0,1,0
area: tooling
---

# A dependency-cruiser rule keeps every package free of file import cycles

## What

Every package's file graph holds no import cycle today (a dependency-cruiser JSON export checked for strongly connected sets, with a planted cycle as the positive control), but `.dependency-cruiser.ts` has no `no-circular` rule, so nothing keeps it so. Add a `no-circular` rule over `packages/`, with a test that a planted cycle fails it.

## Why

A zero nothing enforces drifts, and a file import cycle makes load order matter.

## Done when

`pnpm depcruise` passes on main and refuses a planted two-file cycle in any package.

## Evidence

Filled at landing: what ran and where its output is.
