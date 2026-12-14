---
kind: bug
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 1,2,2,1,1
area: tooling
plan: unwired-tool
---

# An apart program's implementing literal takes the merged program's call arguments for its interface method

## What

Hand the call arguments the merged program passes to an interface method to the implementing object literal in a program walked apart (`WORLDS_APART`), keyed by declaration rather than node. In `tests/tooling/unwired/graph-programs-apart.int.test.ts`, with `total` live, the scan reports `member-write-only Wire.cost.extra`, though the ui's `turnCost` reads `extra` through `Api.run`.

## Why

A program walked apart never sees the merged program's arguments, so a member read only through that call reads as write-only: a false finding that invites a removal.

## Done when

The planted case with `total` live reports no `member-write-only` row for `Wire.cost.extra`, and goes red when the argument hand-off is removed.

## Evidence

Filled at landing: what ran and where its output is.
