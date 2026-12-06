---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 1,1,1,1,2
area: inference
plan: model-facts
---

# Gemini 4 and Gemini 3.6 and later offer no sampler the vendor ignores

## What

State the sampling set for `gemini-4-*`, `gemini-3.6-flash`, `gemini-3.8-flash` and the ids they serve as `seed` and `stop` only. Drop the penalties from the native Gemini rows and fix the cite at `packages/inference/src/capability/sources/curated/google.ts:373-391`. The family row states the samplers for every Gemini id (`:57`).

## Why

Live, `temperature: 0, topK: 1` gave four different replies in four calls on `gemini-3.6-flash` and `gemini-4-hydrogen` and one reply four times on `gemini-3.1-flash-lite`; no warning header came back. Penalties answer 400 `Penalty is not enabled for this model` on the raw API, and the package drops them first, so the knobs only mislead (`docs/law/google-gemini-api-surface.md`).

## Done when

The resolved sampling for those ids holds no temperature, top-p, top-k or penalties, and a preset temperature on them yields a `sampling_knob_dropped` warning.

## Evidence

Filled at landing: what ran and where its output is.
