---
kind: work
status: doing
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a792bc53ad2ead79a
plan: inference-flow
---

# The agent-sdk seed frame common fields and the store's delete are pinned by tests

## What

In `packages/inference/src/backends/agent-sdk/session/`, the `common` fields `buildSeedFrames` writes (`isSidechain`, `userType`) and the `delete` that `turnStore` returns survive mutation. Add tests through the session store's real door that fail when any of them changes.

## Why

A wrong seed field could change how the runtime reads a seeded session and no test would go red. From the sdk6 lane's mutation run (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

`pnpm test:mutation` over the frames `common` fields and `turnStore`'s returned `delete` leaves no survivor.

## Evidence

Filled at landing: what ran and where its output is.
