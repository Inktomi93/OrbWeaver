---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a9335882c567531f6
plan: model-facts
---

# Keys lane leftovers: two-server cases for the structured target, media and cache, the duplicate view fields and the uncomposable copy

## What

From the keys, planners and resolve review (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the structured target, media and cache planners lack two-server cases; `ResolvedConnectionView` in `packages/contracts/src/inference/resolved.ts` keeps `providerId`, `wire` and `api` beside the new `route`, two homes for one fact; the lint rule misses namespace-import reads of the protocol default and `WIRE_DEFS`, a literal api passed to the fold, and model-name sniffs by regex or prefix; the uncomposable copy says "this protocol" for a per-route fact; the client shows edit rows for server features nothing reads until 4831.

## Why

Each gap lets a route fact drift back into a wire or name branch, or shows a user a control that does nothing.

## Done when

Two-server cases for each named planner; the view reads the route alone; the rule catches each named shape with a planted case; the copy names the route; no edit row shows for an unread feature.

## Evidence

Filled at landing: what ran and where its output is.
