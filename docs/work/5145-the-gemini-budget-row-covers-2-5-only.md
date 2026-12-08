---
kind: bug
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# The Gemini budget row covers 2.5 only, with its real range

## What

Narrow the shared Gemini budget row in `packages/inference/src/capability/sources/curated/google.ts` to the 2.5 ids, with each model's real budget range. Evidence: `reports/inference-reasoning-audit/2026-12-08-verified.md`, C3 and C4.

## Why

The shared 1024-32000 range is wrong for Flash and Flash-Lite, and its Gemini 3 match would flip those ids to budget mode on OpenRouter if the catalog ever stated `supports_max_tokens`.

## Done when

Gemini 3 ids match no budget row, and a planner case sends each 2.5 model's range.

## Evidence

Filled at landing: what ran and where its output is.
