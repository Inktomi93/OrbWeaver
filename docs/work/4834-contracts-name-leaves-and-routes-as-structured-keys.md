---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,1,1,2,2
area: contracts
plan: model-facts
---

# Contracts name leaves and routes as structured keys, never strings

## What

Owner asked "what other shapes are wrong" (deja:46c4a72e-b143-4127-90fd-269d7193fc55). `LeafName` and `leafNameOf` in `packages/contracts/src/inference/capability/facts.ts` join leaf keys with a separator and the client row table, React keys and `data-fact` read the string; `ResolvedConnectionView` in `packages/contracts/src/inference/resolved.ts`, the cache context in `packages/contracts/src/inference/cache-policy.ts`, the usage leg in `packages/contracts/src/inference/usage.ts` and `CapabilityExplanation` in `packages/contracts/src/inference/capability/explain.ts` carry loose wire, api or provider members instead of a `RouteKey`; the warning `route` in `packages/contracts/src/inference/warnings.ts` is a joined provider-and-api string; `declared_overrides_measured` in `packages/inference/src/capability/synthesize.ts` compares top-level block keys, not leaves; `WIRES_ADDING_THINKING_BUDGET` and `WIRES_REQUIRING_OUTPUT_CAP` in `packages/contracts/src/inference/capability/reads.ts` are sets, not total wire records; the catalog entry spells price in a second vocabulary beside `tokenPricingSchema`; the headers of `packages/db/src/schema/connection.ts` and `packages/db/src/schema/credentials.ts` describe columns that do not exist.

## Why

Decisions 1 and 10: a route is a structured record and a leaf is a key tuple; a string copy drops the sampler envelope and native-chat members, and a set over wires does not fail `tsc` when a wire is added.

## Done when

No contract shape names a leaf or route with a joined string; the listed shapes carry `RouteKey`; the overlap warning compares leaf tuples; the wire tables are total records; the catalog price decodes to `TokenPricing`; the db headers match their tables; `pnpm typecheck` across every program passes.

## Evidence

Filled at landing: what ran and where its output is.
