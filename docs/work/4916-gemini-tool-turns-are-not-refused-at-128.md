---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,1,1,0,1
area: inference
plan: model-facts
---

# Gemini tool turns are not refused at 128 declarations

## What

Drop `maxToolDefinitions: 128` from the Google family row (`packages/inference/src/capability/sources/curated/google.ts:60-61`), or restate it from a probe at the real limit with the result cited. The executor refuses a turn past the ceiling (`packages/inference/src/roles/executor.ts:21-30`).

## Why

Live, `gemini-3.1-flash-lite` served requests with more than 128 tool declarations and with 600, both 200, and no docs page states a cap. The executor refuses turns the vendor serves (`docs/law/google-gemini-api-surface.md`).

## Done when

A capability test resolves no tool ceiling for `gemini-3.1-flash-lite`, or one backed by a probe cited on the row.

## Evidence

Filled at landing: what ran and where its output is.
