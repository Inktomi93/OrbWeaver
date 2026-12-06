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

# Gemini ids that answer 404 for a new project are not offered

## What

Unlist `gemini-2.5-pro`, `gemini-2.5-flash`, `gemini-2.5-flash-lite` and `gemini-4-argon` on the `google` route with the probe as evidence, and drop their price rows (`packages/inference/src/capability/sources/curated/google.ts:24,33`; the existing unlist rows are at `:141-167`). The catalog lists what `models.list` returns, which still names all four with `generateContent` (`packages/inference/src/catalog/google.ts:42-54`).

## Why

Live, each answers 404 `This model ... is no longer available to new users. Please update your code to use models/<replacement>`, so a user who picks one gets a 404 on every send. The docs say these redirect; the probe outranks them for this key (`docs/law/google-gemini-api-surface.md`, <https://aistudio.google.com/docs/deprecations>).

## Done when

The catalog for the `google` route omits the four ids, shown by a listing case on the recorded `models.list` answer.

## Evidence

Filled at landing: what ran and where its output is.
