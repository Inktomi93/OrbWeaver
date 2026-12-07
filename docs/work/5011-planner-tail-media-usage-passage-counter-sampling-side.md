---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,2,1
area: inference
plan: model-facts
---

# Planner tail: media usage, passage counter, sampling, side-gen and role-client outcomes

## What

Finish the planner and role leads the first pass did not reach: image usage spellings in `plan/media.ts`, `passageCounterOf`, the `plan/sampling.ts` branches, `mergesExtras`, the embed instruction, the rerank onnx target, side-generation images, speaker names and warning dedupe, the role-client and executor outcomes, and the unreachable list (side-gen api null, `route/select.ts`, `executor.ts`, `reasoning.ts` tails, `target.ts`, `media.ts`), which gets typed away or deleted with evidence.

## Why

The first planner pass covered the listed leads and stopped short of this tail; these outcomes still run with nothing checking their values. Leads are in `reports/test-audit/2026-12-07/` reports nine and ten.

## Done when

Each lead has a stated-value case proved red, is named with the existing test that covers it, or is narrowed by type or deleted with evidence.

## Evidence

Filled at landing: what ran and where its output is.
