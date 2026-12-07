---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: D
scores: 1,0,1,0,0
area: inference
lane: wt/agent-a03dfaf5a502854d2
plan: model-facts
---

# Provider event names, breakpoint lifetimes and metadata readers are named constants

## What

- `packages/inference/src/backends/http/turn-span.ts:35,37,53`, `retry.ts:117,123`, `error-classify.ts:519,524`, `agent-sdk/log.ts:24`: import every `provider.*` event name from `http/provider-log.ts` (`PROVIDER_CACHE_EVENT` exists).
- `packages/inference/src/backends/http/response-cache.ts:126` `BREAKPOINT_TTLS`: name the standard and long rows and build the tuple from them.
- `packages/inference/src/backends/wire/vendor-metadata-witness.ts:19` `MetadataVerdict`, `:116` `fieldsReadBy` and `google/refusal.ts:29` `REFUSAL_READER`: one reader id both sides import.
  P3 pointers: reports/inference-crunch/shard-3.md lines 15-17, 19, 28-30, 49-54; reports/inference-crunch/shard-4.md lines 27-30, 53-56, 58, 59, 67; reports/inference-crunch/shard-5.md lines 52-88 except 62

## Why

A reorder of `BREAKPOINT_TTLS` makes Chat send the long lifetime, and a renamed reader empties the refusal's inspected list, with no tsc error.

## Done when

rg finds each `provider.*` event literal once under `packages/inference/src`, and a reorder of the breakpoint rows fails tsc.

## Evidence

Filled at landing: what ran and where its output is.
