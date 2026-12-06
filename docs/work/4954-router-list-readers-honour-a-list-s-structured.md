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

# Router list readers honour a list's structured_output false

## What

The NanoGPT and LiteRouter list readers state no structured output for a model whose list row says `structured_output: false`, so a curated family claim (Qwen's schema output) cannot survive on that route. Also state the output cap where the list gives one, for Kimi K3, Muse and Grok on NanoGPT, which fall to the assumed 4096 today.

## Why

`docs/law/model-matrix-open-families.md`: a schema turn is sent to a route that refuses it, and three models are capped at an assumed 4096 output.

## Done when

Resolve cases show a list row with `structured_output: false` offering no schema output, and the three models' output caps from the list or a cited fallback.

## Evidence

Filled at landing: what ran and where its output is.
