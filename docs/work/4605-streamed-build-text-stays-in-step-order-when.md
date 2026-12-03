---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: C
scores: 1,1,1,1,1
area: server
lane: stream-order
plan: buddy
---

# Streamed build text stays in step order when a progress frame collapses

## What

`pushCollapsing` in `packages/server/src/transport/trpc/stream/frame-queue.ts` replaces a pending invalidation at its older position, which leaves the previous step's stream frame at the tail, so the next step's text folds onto it under the later step's time. A collapse must not let a later stream increment fold across a frame that was pushed between them.

## Why

Under backpressure the Den repaints one step's text as the next step's live tail. The file header's own rule says the next text frame starts a new frame once anything is queued behind the last one. Reproduced against the real queue module.

## Done when

`tests/server/transport/trpc/stream/workload-stream-fold.int.test.ts` gains a case mixing progress and stream frames that drains them in generated order, red before the fix.

## Evidence

Filled at landing: what ran and where its output is.
