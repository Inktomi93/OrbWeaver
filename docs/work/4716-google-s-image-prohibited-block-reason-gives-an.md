---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# Google's image-prohibited block reason gives an empty answer instead of a refusal

## What

`packages/inference/src/backends/google/refusal.ts` gates on the SDK's normalised finish reason, and `IMAGE_PROHIBITED_CONTENT` maps to other, so that block returns an empty answer. Read the raw block reason. Review: `reports/code-reviewer/2026-12-04-model-facts-wire.md` P2-3.

## Why

A blocked Google turn must carry its reason; this block reason still reads as an empty success.

## Done when

`IMAGE_PROHIBITED_CONTENT` produces a refusal with its reason on chat and a refused result on the image path, each with a case.

## Evidence

Filled at landing: what ran and where its output is.
