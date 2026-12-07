---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,2,2,1,1
area: inference
plan: model-facts
---

# Route keys build from folded features and compare every member

## What

- `packages/contracts/src/inference/providers.ts:178` `routeKeysOf` and `:207` `leadingRouteKey`: build each key from the folded route features, as `packages/inference/src/resolve/resolve-task.ts:706` does, so an unstated `nativeChat` keys the same before and after route choice.
- `packages/inference/src/identity/route-key.ts:10` `routeMatches`: compare through a table mapped over `keyof RouteKey`, so a new route member fails tsc.
  P3 pointers: reports/inference-crunch/shard-8.md lines 33, 39, 51, 53, 59, 61, 93-97, 101-105, 121

## Why

The compiler accepts a route key built from unfolded features and a match function that skips a new route member.

## Done when

A `curatedKind` read under `routeKeysOf` matches a row stated with `nativeChat: "none"` on a route that leaves it unstated, proved red first, and a plant that adds a `RouteKey` member fails tsc at `routeMatches`.

## Evidence

Filled at landing: what ran and where its output is.
