---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,2,0,0
area: inference
lane: wt/agent-aee054ad8b9a0c203
plan: model-facts
---

# Provider row schemas and connection labels read one spelling

## What

- `packages/contracts/src/inference/provider-schema.ts:135` `providerRouteSchema`, `:160` `providerRouteInputSchema`, `:173` `providerDefFlatInputSchema`, `:197` `providerDefRoutedInputSchema`, `:219` `providerDefDocumentSchema`: derive the route and row objects from one shared shape, so strict and strip mode are the only difference.
- `packages/contracts/src/inference/providers.ts:79` `qualifiedLabel`: build the label with `CONNECTION_LABEL_SEPARATOR` (move it from `connection.ts:58` into `providers.ts` and re-export it).
  P3 pointers: reports/inference-crunch/shard-1.md lines 12, 14-19, 40-51, 56

## Why

A field added to one row schema is stripped by its twin, and the label separator can change without the admin label guard following it.

## Done when

rg finds no `·` literal in `packages/contracts/src/inference/providers.ts`, and a plant that adds an optional field to `providerRouteSchema` alone fails tsc.

## Evidence

Filled at landing: what ran and where its output is.
