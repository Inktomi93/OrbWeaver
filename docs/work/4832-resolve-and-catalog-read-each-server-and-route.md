---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,1,1,2,2
area: inference
plan: model-facts
---

# Resolve and catalog read each server and route fact at one level

## What

Owner asked "what other shapes are wrong" (deja:46c4a72e-b143-4127-90fd-269d7193fc55). `packages/inference/src/catalog/listing.ts` and `packages/inference/src/backends/openai-compat/diagnostics.ts` read `keyCheckPath`, `forbiddenIsNotCredentialVerdict` and `modelInfoApi` from the registered row while a turn reads the folded connection features; `providerWire` and `providerDialect` in `packages/contracts/src/inference/providers.ts` answer server questions (catalog reader, router listing) from the first route and `packages/inference/src/resolve/resolve-task.ts` calls them though their header says a resolve never does; `curatedKind` and `curatedRows` are queried with provider and wire only, so an api-narrowed curated row never matches there; the curated sampler sets in `packages/inference/src/capability/sources/curated/local-servers.ts` match provider alone and apply to responses cells; the vllm responses route in `packages/contracts/src/inference/builtin-providers.ts` has no `serves` and claims embed, rerank and image tasks; `keepAlive` and `numBatch` sit in the server features though they are native-route options; `tokenizeApi` is route-level in code while `docs/plans/model-facts/design.md` and `docs/law/inference-model-facts-detail.md` call it server-level, and the server count endpoint and the route bias spelling share it; the `behave-as.ts` comment calls every detecting row single-route. Add a server-level catalog member to the row schema and route each read through one fold.

## Why

Decision 4 splits server facts from route facts; one fact read at two fold levels gives a declared or detected server different answers in listing and resolve.

## Done when

Each fact has one reader at one level; resolve and catalog never read the first route for a server question; curated queries pass the selected route key; the vllm responses route states its tasks; the docs match the code on `tokenizeApi`; cases cover a declared `modelInfoApi` and a vllm responses pin.

## Evidence

Filled at landing: what ran and where its output is.
