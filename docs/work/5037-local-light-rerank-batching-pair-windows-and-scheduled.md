---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
lane: wt/agent-ac85420d12224004a
plan: model-facts
---

# Local-light rerank batching, pair windows and scheduled batching have cases

## What

Cover rerank batching and the sequence-classification head, `fitPairToWindow`, and the scheduled cache's length-ratio batching through the kernel harness or the module's own door.

## Why

The local-light passes covered the rest; these paths still run with nothing checking them.

## Done when

Each has a case with a stated value proved red; the worker call cap is recorded unreachable, since it equals the scheduled cache's.

## Evidence

Filled at landing: what ran and where its output is.
