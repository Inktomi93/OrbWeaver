---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
lane: audit2-server
plan: buddy
---

# No cache marker ever lands on a tool-only build's history

## What

The measurement lane found it while A/B-ing the trim: on a tool-only build the history pin never places. `sendCopy` pins the covering depth of the last record row (`substrate/context.ts:267`), and the placer places at that depth and depth+2 (`backends/wire/cache-control.ts:184`) — but the compute collapses to depth 0 for a history whose every exchange is transparent to the depth axis, and the placer never places depth 0 (the volatile tail, `prompt-cache.ts:20`).

So the provider matched a prefix by luck of the floor estimate rather than by a marker the build placed: 3,200 matched and 8,800 re-created on the 12.8k prompt.

## Why

The build pays to re-create history the cache should have kept, and a tool-only build is the familiar's ordinary shape — a plan-free build that reads and edits all the way. The step record cannot show this: it reports the request, not whether a marker was placed.

## Done when

A tool-only build places a history marker at a depth the placer accepts, or the depth computation and the placer agree by type that 0 is a placeable depth for this shape; a case drives a build with no materialized user turn and asserts the wire body carries the marker, and the step record names the placed depth.

## Evidence

Filled at landing: what ran and where its output is.
