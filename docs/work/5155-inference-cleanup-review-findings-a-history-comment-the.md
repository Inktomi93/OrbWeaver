---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: model-facts
---

# Inference cleanup review findings: a history comment, the sleep key spelled thrice, and the auto state-capture order untested

## What

From `reports/code-reviewer/2026-12-08-inference-cleanup-steps-1-4.md`: rewrite the history comment at `packages/contracts/src/inference/features.ts` near the sleep-key leaf (F3); spell `is_sleeping` once and read it in `features.ts`, `packages/contracts/src/inference/builtin-providers.ts` and the client editor's unset text in `packages/client/src/lib/endpoint-feature-leaves.ts` (F4); add a case for the default `auto` state-capture vehicle on a route where thinking withdraws the forced choice, which now takes the structured round first (F6).

## Why

A comment states history, one default has three spellings that can drift, and a documented routing rule has no test.

## Done when

The comment states the rule only, `is_sleeping` appears once in source, and a state-round case on the `auto` vehicle shows the structured round first on a thinking route.

## Evidence

Filled at landing: what ran and where its output is.
