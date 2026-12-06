---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: B
scores: 2,2,1,1,1
area: inference
plan: model-facts
---

# Router-served thinking models replay their reasoning in tool loops

## What

Probe whether OpenRouter, LiteRouter and NanoGPT forward `reasoning_content` back to Kimi, GLM 5.4, MiniMax, MiMo, Hy4 and DeepSeek. Where they do, state reasoning replay on those routes, so a tool loop sends the prior reasoning back as the model author requires.

## Why

The authors of these models require the reasoning sent back on each tool-loop step, and our router routes resolve replay none, so multi-step tool turns on these models can fail or lose coherence (`docs/law/model-matrix-open-families.md`).

## Done when

A probe row per router records the forwarding behaviour, and a two-step tool turn on one such model over each router that forwards it carries the reasoning back, pinned by a wire case.

## Evidence

Filled at landing: what ran and where its output is.
