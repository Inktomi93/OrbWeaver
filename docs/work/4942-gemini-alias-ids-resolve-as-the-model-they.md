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

# Gemini alias ids resolve as the model they serve

## What

Give `gemini-flash-latest`, `gemini-flash-lite-latest`, `gemini-pro-latest`, `gemini-3.1-flash-lite-preview`, `gemini-3.5-flash`, `gemini-3.7-flash` and the `-customtools` and robotics ER 2 ids the reasoning, window, output and price facts of the model each one serves, on both the native and compat routes. Read the served model from the vendor's list or deprecations page.

## Why

No reasoning row matches these ids, so the effort picker does nothing, and the pro and flash aliases think into a small cap and end on MAX_TOKENS. Their window and price rows also miss them (`docs/law/model-matrix-google-gemini.md`, gap lines 19, 20, 27 and 28).

## Done when

A resolve case per alias shows the served model's effort levels, window and price.

## Evidence

Filled at landing: what ran and where its output is.
