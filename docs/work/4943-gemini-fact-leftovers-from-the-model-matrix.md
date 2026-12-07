---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Gemini fact leftovers from the model matrix

## What

Work through gap lines 7-11, 16, 18 and 21-26, 29 and 30 of the Gemini section in the cb-mx-google-deepseek lane report (`docs/law/model-matrix-google-gemini.md` holds the evidence). These cover the Gemini 4 output cap and compat window, prefill and cache cells, the tool cap, native audio and file plus compat audio, compat mid-history system, the compat parallel control and `json-object`, Gemini 3 default effort, ignored samplers, the input limit and the 2.5-flash-lite default. Skip any line that items 4913, 4914, 4916, 4917 or 4937 already landed.

## Why

Each is a wrong or missing fact against the vendor's live behaviour, which the matrix lane measured.

## Done when

Each line is fixed with a cite or closed with a reason, and the matrix doc's verdict for that cell reads MATCH.

## Evidence

Filled at landing: what ran and where its output is.
