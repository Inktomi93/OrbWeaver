---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,2,0,1
area: inference
lane: wt/agent-a2ec2ce0fd8ffc78e
plan: model-facts
---

# Curated and measured rows name providers and models through typed homes

## What

- `packages/contracts/src/inference/builtin-providers.ts:16` `BUILTIN_PROVIDER_ROWS`: export a `BuiltinProviderId` type, and type the curated and measured row `match.provider` with it (`packages/inference/src/capability/sources/curated/*.ts`, `measured/*.ts`).
- `packages/inference/src/capability/sources/measured/literouter.ts:8` `LITEROUTER` and `curated/hosted-routers.ts:57,75`: use `LITEROUTER_PROVIDER_ID`.
- `packages/inference/src/capability/sources/measured/nanogpt.ts:9` `NANOGPT`, `curated/hosted-routers.ts:49,67`, `curated/embedders.ts:25,42`, `curated/anthropic.ts:220`, `packages/inference/src/catalog/endpoint.ts:393`: add `NANOGPT_PROVIDER_ID` beside the other provider id constants and use it.
- `packages/inference/src/capability/sources/curated/deepseek.ts:13` `DIRECT_MODELS`, `:14` `FLASH_IDS`, `:52`, `:133`: build the regex and the id lists from one id table.
- `packages/inference/src/capability/sources/curated/local-light.ts:49,95`: keep the literal ids, and check that every `LOCAL_LIGHT_SEED_ROWS` model and earlier model has a curated row.
  P3 pointers: reports/inference-crunch/shard-5.md lines 109-115; reports/inference-crunch/shard-6.md lines 14-22, 32, 34

## Why

A misspelt provider id parses through `providerIdSchema` and matches nothing, and a model id added to one DeepSeek list misses the others.

## Done when

A plant of `provider: "nanogtp"` in a curated row fails tsc, rg finds no bare `"literouter"` or `"nanogpt"` provider id outside `packages/contracts/src/inference/provider-id.ts` and `builtin-providers.ts`, and a test fails when a seed model has no curated row.

## Evidence

Filled at landing: what ran and where its output is.
