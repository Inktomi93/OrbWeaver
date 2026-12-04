---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: model-facts
---

# Hosted catalog rows drop an unknown modality with no warning

## What

The OpenRouter reader now names an unknown modality on the catalog warn line, but the NanoGPT, LiteRouter, DeepSeek and llama.cpp row mappers (`hostedInput`, `llamaCppRowInput` in `catalog/endpoint.ts`) still drop one silently because they have no warn sink. Give them the same witness. Source: lane report `reports/lanes/2026-12-04-model-facts-stages-9-10.md`.

## Why

The same silent drop 4658 fixed for one reader remains in four others.

## Done when

Each hosted row mapper names an unknown modality on the catalog warn line, with a case per reader.

## Evidence

Filled at landing: what ran and where its output is.
