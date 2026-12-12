---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# A Gemini listed thinking flag never folds a contradictory reasoning cell

## What

A Gemini model listed with `thinking: true` over a curated `mode: none` folds `{mode: none, enabled: true}` through `synthesizeCapability` and the Google advertised reader. Make the fold or the reader never state enabled without a mode the row allows. Source: `reports/lanes/2026-12-12-iu26-inference-review-p3s.md` draft 6 (reproduced by probe).

## Why

A contradictory reasoning cell lets the planner send thinking the model does not take, or hide thinking it does.

## Done when

A red case through `synthesizeCapability` shows the folded cell agrees with the row's allowed modes.

## Evidence

Filled at landing: what ran and where its output is.
