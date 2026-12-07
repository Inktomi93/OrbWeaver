---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,0,2,0,1
area: inference
lane: wt/agent-a03dfaf5a502854d2
plan: model-facts
---

# The V4 stream fold and the SDK warning map end in an exhaustive check

## What

- `packages/inference/src/backends/language-model/stream.ts:461` `applyContentPart`: narrow by the `content` part types and end in `assertNever`.
- `stream.ts:537` `applyControlPart`: the same over the `control` part types.
- `packages/inference/src/backends/language-model/result.ts:143` `resolvedWarningOf`: `switch (warning.type)` with `assertNever`.
  P3 pointers: reports/inference-crunch/shard-5.md lines 28, 30, 38, 42-50, 118

## Why

A part type mapped to `content` or `control` in `PART_ROLE`, or a new `SharedV4Warning` type, compiles and is dropped or relabelled.

## Done when

A plant that maps a new part type to `content` in `PART_ROLE` fails tsc in `applyContentPart`.

## Evidence

Filled at landing: what ran and where its output is.
