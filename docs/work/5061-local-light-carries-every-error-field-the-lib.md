---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,2,1,0
area: inference
lane: wt/agent-af0369a97a55f8581
plan: model-facts
---

# Local-light carries every error field, the lib's device list and one score per document

## What

- `packages/inference/src/backends/local-light/worker-cache.ts:40` `providerFields`: read the carried fields from one `ProviderError` accessor, so `imageRefusals` and `uncomposable` cross the worker.
- `model-cache.ts:68` `DEVICE_TYPES`, `:69` `DATA_TYPES`: `satisfies Record<DeviceType, true>` and `Record<DataType, true>` tables.
- `model-cache.ts:508,738` `readScores` / `scorePairs` and `tasks.ts:164`: refuse a score batch whose length differs from its input, and drop the `?? 0`.
- `packages/inference/src/contract/runtime.ts:364`, `contract/local-light.ts:51`, `contract/local-light-worker.ts:53`: declare the worker options once and extend them.
  P3 pointers: reports/inference-crunch/shard-3.md lines 8, 9, 31-39

## Why

A short score batch ranks a document at 0, a new lib device is never selectable, and the options and error fields are copied lists tsc does not compare.

## Done when

A rerank test with a short score batch fails with a `ProviderError`, proved red first, and a plant that adds a field to the worker options alone fails tsc where the config is built.

## Evidence

Filled at landing: what ran and where its output is.
