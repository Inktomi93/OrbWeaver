---
kind: bug
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,0,1,0
area: workloads
lane: wt/agent-a7d058fb772a52417
---

# The funded tenant rows suite's bulk memory case finishes inside its budget

## What

The case `bulk memory uses admitted Utility funding` in `tests/server/domain/workloads/persistence/funded-tenant-rows.int.test.ts` takes about 4.9 to 6.2 seconds against its 5 second budget, so it fails under load.

## Why

A case that sits at its timeout fails at random on a busy box and in CI, which hides real reds behind noise.

## Done when

The case finishes well inside its budget on a loaded box, by doing less work per run or by a measured budget that the suite's slow-test rules allow, and passes ten runs in a row under the floor's normal parallelism.

## Evidence

Filled at landing: what ran and where its output is.
