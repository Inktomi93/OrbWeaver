---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Gemini 4 rows state implicit prompt caching and the context window

## What

From the Gemini 4 effort lane (`docs/law/google-gemini-api-surface.md`): the implicit-cache row in `packages/inference/src/capability/sources/curated/google.ts` stops at Gemini 3, so every Gemini 4 turn carries `cache_control_adjusted`; a live Gemini 4 turn reported a context window of 8192 where the docs state 1048576.

## Why

Every Gemini 4 turn shows a false cache warning, and a wrong window trims history the model could have kept.

## Done when

Gemini 4 rows state implicit caching and the documented window; a live probe confirms both; a capability case pins each.

## Evidence

Filled at landing: what ran and where its output is.
