---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: test-foundation
---

# snap suites drive the snap tool through its index

## What

Move every tests/tooling/<x>/\*\* import of a tooling/src/snap module other than its index onto tooling/src/snap/index.ts, and delete or rewire each snap export only a test reaches. Counts at d175e26040: 397 `pnpm depcruise:tools` edges into snap (384 from tests/tooling/snap, 6 cache-check, 4 floor, 2 cpu-profile, 1 motion-audit) and 11 `pnpm knip:tools` rows under tooling/src/snap.

## Why

Spine-Testing §9 tooling scope (5469): a suite that reaches past the door tests a path no run takes.

## Done when

`pnpm depcruise:tools` reports no edge into tooling/src/snap and `pnpm knip:tools` no row under it; the snap suites pass.

## Evidence

Filled at landing: what ran and where its output is.
