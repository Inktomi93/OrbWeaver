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

# Wire-subset keywords, image-drop warnings and the unstated cost reason are typed members

## What

- `packages/contracts/src/inference/wire-subset.ts:195` `WireSubsetFields.strip` / `.refuse`, `:38` `NUMBER_RANGE_KEYWORDS`, `:243` `GEMINI_STRIPPED`: one JSON Schema keyword tuple, with the sets typed `ReadonlySet<JsonSchemaKeyword>`.
- `packages/contracts/src/inference/warnings.ts:259` `emittedWarningSchema`: build the `imageFeatureDropped` schemas from `IMAGE_DROP_FIELDS` through a total `Record<ImageDropField, …>`.
- `packages/contracts/src/inference/usage.ts:434` `withStatedReason`: spell the reason through a constant typed `UnpricedReason`, shared with `costUsageOf` (`:316`).
  P3 pointers: reports/inference-crunch/shard-1.md lines 52-55; reports/inference-crunch/shard-2.md lines 41-47

## Why

A misspelt refuse keyword disables the refusal, a new image-drop field is refused at runtime, and the legacy cost reason is spelled in a function that returns `unknown`.

## Done when

A plant of a misspelt keyword in a `refuse` set fails tsc, and a plant that adds an `IMAGE_DROP_FIELDS` member fails tsc at `emittedWarningSchema`.

## Evidence

Filled at landing: what ran and where its output is.
