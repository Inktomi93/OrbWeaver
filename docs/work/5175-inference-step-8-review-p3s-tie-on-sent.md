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

# Inference step 8 review P3s: tie on sent levels, cache-hit price test, side-gen wrappers, copied test logic, stale doors doc

## What

From `reports/code-reviewer/2026-12-09-inference-cleanup-step-8.md`: compare the effort level each route sends, not the warning label, in the route tie (`select.ts`, `compose.ts`) (F3); pin the zero price on a response-cache hit (F4); fold the four remaining `sideGen` wrappers (F5); stop copying production logic in `refusal-metadata.int.test.ts` and `route-choice.int.test.ts` (F6); drop the removed `supportsToolInputExamples` from `docs/law/inference-door-exports-detail.md` (F7); remove the migration history from the `catalog-keys.ts` comment and test 5115's null finish reason (F8).

## Why

A tie on labels lets native win while clamping lower, and copied logic and missing pins let regressions pass.

## Done when

Each finding's case passes and goes red on its defect, and the doors doc lists only live exports.

## Evidence

Filled at landing: what ran and where its output is.
