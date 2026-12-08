---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Contracts read wire facts and the route-identity rule checks contracts

## What

- `packages/contracts/src/inference/provider-schema.ts:80,83` `dialectIssues` and `packages/contracts/src/inference/providers.ts:249` `providerDialect`: read `WIRE_DEFS[route.wire].takesDialect` (`packages/contracts/src/inference/wires.ts`), not `route.wire === "openai-compat"`.
- `provider-schema.ts:124` `baseUrlIssues`: read `WIRE_DEFS[route.wire].runtime`, not `route.wire === "agent-sdk"`.
- `providers.ts:165` `catalogSourceOf`: stop comparing `catalogReaderOf(provider)` with `"openrouter"`; key the catalog tables (`packages/inference/src/roles/catalog-warms.ts`, `packages/inference/src/catalog/listing.ts`) by a source the reader table states.
- Turn `orb/no-route-identity-branch` on for `packages/contracts/src/inference/**` in `eslint.config.ts`, with a scope that keeps the protocol tables legal.

## Why

The rule scopes only `packages/inference` and `packages/server`, so contracts still branches on wire and catalog-reader names where a wire fact exists.

## Done when

`pnpm lint:eslint packages/contracts/src/inference` passes with the rule on, and a planted `route.wire === "openai-compat"` in `provider-schema.ts` fails it.

## Evidence

Filled at landing: what ran and where its output is.
