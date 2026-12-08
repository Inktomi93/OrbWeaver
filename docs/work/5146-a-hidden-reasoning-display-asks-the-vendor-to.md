---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# A hidden reasoning display asks the vendor to hide it

## What

When the preset hides reasoning, send OpenRouter's `exclude` and Google's `includeThoughts: false` as route features instead of dropping the knob. Evidence: `reports/inference-reasoning-audit/2026-12-08-verified.md`, C9.4.

## Why

Both vendors honour a hide, but the display knob drops on those routes, so hidden reasoning still streams and costs bandwidth.

## Done when

A planner case per route sends the hide, and the probe shows no reasoning parts back.

## Evidence

Filled at landing: what ran and where its output is.
