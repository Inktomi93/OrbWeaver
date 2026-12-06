---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,1,2,2,1
area: server
plan: model-facts
---

# A generation usage leg names its route, not a loose provider and wire

## What

From the keys lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55). `generationUsageLegShape` in `packages/contracts/src/inference/usage.ts` carries a loose `provider` and `wire`; `chat_generation_observations` stores both and the observation writer matches on them, and the stats rebuild reads `leg.provider` for rollups and `leg.wire === "agent-sdk"` for the notional flag. Design ruled: a new leg carries `route: RouteKey`; the observation table gains a `route` column that a migration (generated on main) fills from the row's connection where it still exists, and a row whose connection is gone reads `route: null` as a typed historic state, never a fabricated route; notional reads the route runtime fact (subprocess) instead of a wire compare; `provider` stays as a read-only column for the rollup group-by and `wire` is dropped.

## Why

A loose wire and provider on stored spend is the string-keyed shape the plan removes, and the notional rule branches on a wire name.

## Done when

New legs store the structured route and no wire; the `wire` column stays as a read-only historic column, nullable, typed by the wire tuple, with a CHECK that a row carries a route or a historic wire; old rows read `route: null` and nothing is invented; notional reads the runtime fact (subprocess) from the route's wire or the historic wire, with a case for a subprocess route, a hosted route and an old agent-sdk row whose connection is gone; stats rollups group by provider as before, with live equal to Recompute on old and new rows; the schema change ships as a numbered migration. Owner-delegated ruling, option A (deja:46c4a72e-b143-4127-90fd-269d7193fc55).

## Evidence

Filled at landing: what ran and where its output is.
