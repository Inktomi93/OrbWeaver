---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,0,1,0,2
area: inference
plan: model-facts
---

# A continue on Gemini 4 and Gemini 3.5 Flash is refused before the send

## What

State `assistantPrefill: false` for `gemini-4-*` and move `gemini-3.5-flash` from the `true` row to the `false` row (`packages/inference/src/capability/sources/curated/google.ts:468-485`). Restate `gemini-3.5-flash` and `gemini-3.7-flash` to the facts of the model each one serves: the replies report `modelVersion` `gemini-3.6-flash` and `gemini-3.8-flash`.

## Why

Live, a request ending with a model turn answers 400 `Requests ending with a model turn are not supported` on `gemini-4-hydrogen` and on `gemini-3.5-flash`, which is served by 3.6 Flash. The row still says `assistantPrefill: true` for 3.5, so the user sees a vendor error instead of the product's refusal. `gemini-3.1-flash-lite` and `gemini-3-flash-preview` still continue and keep their row (`docs/law/google-gemini-api-surface.md`).

## Done when

A capability test resolves `assistantPrefill: false` for `gemini-4-hydrogen` and `gemini-3.5-flash` on the `google` route, and `true` for `gemini-3.1-flash-lite`.

## Evidence

Filled at landing: what ran and where its output is.
