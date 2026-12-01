---
kind: bug
status: doing
updated: 2026-12-01
priority: P2
challenge: A
scores: 2,2,3,2,2
area: server
lane: buddy-wounds
plan: buddy
---

# A stream frame rides the collapse queue, so backpressure drops the Den's tail

## What

`packages/server/src/transport/trpc/stream/frame-queue.ts:126-133` replaces a frame on the `collapse` queue with the next one, and the new live `stream` member rides that queue; under backpressure a pending increment is replaced instead of delivered, so the Den's tail loses text while a build generates. The header in `packages/server/src/transport/trpc/stream/sources/workloads.ts:15-18` describes the earlier rule. Code-read only, not reproduced. Route increments through a queue that keeps order and never replaces (or coalesce them deliberately with a stated rule and a test that proves no gap in the painted tail).

## Why

The one feature this batch exists for is words arriving as they are generated; a queue that silently replaces them is a progress display that lies under load, which is the hardest kind of red to see.

## Done when

A test pushes more stream frames than the queue holds while a consumer is slow and asserts the concatenated deltas equal what was published, with a positive control that a `progress` frame still coalesces as designed; the header states the rule the queue actually follows.

## Evidence

Filled at landing: what ran and where its output is.
