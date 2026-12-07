---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,2,2,1,1
area: inference
lane: wt/agent-a7822d2b4cf286c75
plan: model-facts
---

# Route keys build from folded features and compare every member

## What

Two sites fold the row's own features before calling `routeKeyOf`, the way the resolver does at `packages/inference/src/resolve/fact-fold.ts`:

- `routeKeysOf` in `packages/contracts/src/inference/providers.ts`
- `leadingRouteKey` in the same file

Both call `foldRouteFeatures(api, provider.features, route.features)`. Add `features` to their `Pick<ProviderDef, ...>`. Their docs state that a key read before a route is chosen covers the row layers only.

Then `packages/inference/src/identity/route-key.ts` `routeMatches` compares through a table typed over `keyof RouteKey`.

Recon: `reports/inference-crunch/recon-5052.md`. No stored key changes: connections store only `DeclaredRouteKey`, and the persisted `RouteKey` values come from the resolver.

## Why

Before a route is chosen, an unstated `nativeChat` keys as `null`. The resolver keys it as `"none"`. So `curatedRouteKind` and `catalog/listing.ts` miss a curated cell that matches `"none"`, and they also drop the row-level features. A new `RouteKey` member does not fail `tsc` at `routeMatches`.

## Done when

- A provider whose `nativeChat` is unstated yields `routeKeysOf(...)[i].nativeChat === "none"`.
- `curatedKind` reads a cell matching `nativeChat: "none"` under that key. Prove this red first.
- A planted `RouteKey` member fails `tsc` at `routeMatches`.
- `openai-list`, `measured-route` and `authored-row-samplers` pass.

## Evidence

Filled at landing: what ran and where its output is.
