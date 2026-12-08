---
kind: bug
status: open
updated: 2026-12-08
priority: P3
challenge: D
scores: 0,0,1,0,0
area: inference
plan: model-facts
---

# Mythos Preview offers low, medium and high effort

## What

Set the Mythos Preview row's `effortLevels` in `packages/inference/src/capability/sources/curated/anthropic.ts` to low, medium, high and max. Evidence: `reports/inference-reasoning-audit/2026-12-08-verified.md`, C2.

## Why

The row lists `max` only, so lower presets drop and a turn asking less clamps to the costliest level.

## Done when

The row lists the four levels with the docs cite, and a planner case sends `medium` as asked.

## Evidence

Filled at landing: what ran and where its output is.
