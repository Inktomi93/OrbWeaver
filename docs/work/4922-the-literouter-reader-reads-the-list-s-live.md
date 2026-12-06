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

# The LiteRouter reader reads the list's live reasoning fields

## What

`reasoning_hint` is on no live row, so `literouterThinking` returns nothing for every model (`packages/inference/src/catalog/endpoint.ts:442-455`). Read `capability_details.reasoning.status` (`supported`, `unsupported`, `unknown`, `reasoning_hidden`) and `supported_parameters` instead, and stop claiming thinking on `reasoning_hidden` rows (`:459`, which reads `capabilities.reasoning`).

## Why

Live, no model gets effort words, and rows with `reasoning_hidden` status, such as every `glm-5.3-flash` variant, still carry `capabilities.reasoning: true`, so the reader claims thinking the user cannot see (`docs/law/literouter-api-surface.md`).

## Done when

A catalog case on a recorded live row gives a `supported` row its efforts and a `reasoning_hidden` row no visible thinking.

## Evidence

Filled at landing: what ran and where its output is.
