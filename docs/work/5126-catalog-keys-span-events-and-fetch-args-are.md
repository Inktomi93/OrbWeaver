---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: D
scores: 0,0,0,1,0
area: inference
plan: model-facts
---

# Catalog keys, span events and fetch args are spelled once

## What

- `packages/inference/src/catalog/mirror.ts:102,113,123,140,147,152,196,200,203,205` `addSpanEvent("cache.warm" ...)` and its sibling events: export one constant per event name and an outcome union for `cache.warm`, and import them in `tests/inference/catalog/mirror-races.int.test.ts`.
- `packages/inference/src/roles/catalog-mirrors.ts:30` `OPENROUTER_CATALOG_KEY`: build it in `packages/inference/src/contract/catalog-keys.ts` with the family terminator, beside the other key families.
- `packages/inference/src/contract/catalog.ts:17` `EndpointFetchArgs`: extend `DetectArgs` instead of re-declaring its fields.

## Why

Standard 8 of the inference law spells a span event name in one constant that every writer and reader imports. `catalog-keys.ts` is the home that keeps one key family from being a prefix of another. Law 2 derives a shape instead of re-listing it.

## Done when

No span event name in `mirror.ts` or its test is a bare literal. Every catalog key is built in `catalog-keys.ts`. `EndpointFetchArgs` derives from `DetectArgs`.

## Evidence

Filled at landing: what ran and where its output is.
