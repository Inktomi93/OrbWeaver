---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: D
scores: 1,0,1,0,0
area: inference
lane: wt/agent-a03dfaf5a502854d2
plan: model-facts
---

# The anthropic and google backends read warning codes, wire ids and vendor keys from named homes

## What

- The P3 findings for `packages/inference/src/backends/anthropic-messages/` and `packages/inference/src/backends/google/`, as written.
  P3 pointers: reports/inference-crunch/shard-2.md lines 24-26, 35, 36, 38-40; reports/inference-crunch/shard-3.md lines 20-27, 47, 48

## Why

Warning codes, the Google wire id and the extras keys are bare literals beside the constants that hold them.

## Done when

rg finds no bare warning code literal and no bare `"google-generative-ai"` under those two backend folders.

## Evidence

Filled at landing: what ran and where its output is.
