---
kind: tooling
status: open
updated: 2026-11-28
priority: P2
challenge: B
area: tooling
plan: unwired-code
---

# A whole-tree unwired graph run peaks under the 16 GB per-run memory bar

## What

The whole-tree pnpm unwired graph run on main peaked the Node process at 16147 MB, with the merged compiler at 12980 MB and a sampled combined peak of 22496 MB (reports/unwired/graph-why.json session.profile.memory).

## Why

The owner's bar is one run's peak under 16 GB, and the scan must also fit modest hardware and a standard CI runner.

## Done when

A whole-tree graph run's Node peak stays under 16 GB on main, measured with --profile=heap, without raising a heap limit, and the profile names what was cut.

## Evidence

Filled at landing: what ran and where its output is.
