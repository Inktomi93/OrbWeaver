---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# Language-model and local-light close their review P3s and lockstep hazards

## What

Every P3 finding and lockstep hazard in `reports/code-reviewer/2026-12-11-inference-read-8-language-model-local-light.md` beyond its two P2s: router citation keys spelled twice, the SDK error matched by name, three stale comments in `model-cache.ts` and `language-model/contract.ts`, a second home for the abort check, the SDK warning feature names mapped to knobs by name, `appliedSampling` re-listing dropped codes, loader frame names and the loaded-marker prefix copied into a test and a script.

## Why

Each hand copy agrees with its source only by luck, and the report's "Enforce now" list orders the type-level fixes.

## Done when

Each finding in that report is fixed or ruled with a reason here, following its "Enforce now" order.

## Evidence

Filled at landing: what ran and where its output is.
