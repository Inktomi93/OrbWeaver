---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Gemini requests never carry a sampler or prefill the vendor refuses

## What

Drop the penalties from the native Gemini 3 row, because the vendor answers 400 "Penalty is not enabled" on every model probed, including `gemini-3.1-flash-lite` and `-customtools`. Drop `frequency_penalty`, `presence_penalty` and `seed` from the compat rows, because each answers 400 there. Move `gemini-3.5-flash` to the no-prefill row, because the 3.6 model serving it answers 400. On compat, refuse a forced tool choice beside a JSON response format by name, because the vendor answers 400 for that pair.

## Why

Each of these is a 400 we send today (`docs/law/model-matrix-google-gemini.md`, gap lines 12-15 and 17).

## Done when

A resolve case per row shows the field is not sent, and a compat schema turn with a forced tool is refused with a named warning rather than a 400.

## Evidence

Filled at landing: what ran and where its output is.
