---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,0
area: inference
plan: model-facts
---

# Router and local tool-choice leftovers and the OpenAI law doc size

## What

From the routers2 lane: LM Studio's Messages route still sends a forced choice to an MLX model; Grok 4.3 parallel calls on NanoGPT are unmeasured (the probe answered 503); `docs/law/openai-api-surface.md` is over the docs size cap, so split it into a second file as the Anthropic and NanoGPT docs are.

## Why

A forced choice the engine refuses fails the turn, an unmeasured fact is a guess, and the oversized doc fails the docs check.

## Done when

The MLX Messages turn sends auto, the Grok fact is measured or closed with a reason, and the docs check passes.

## Evidence

Filled at landing: what ran and where its output is.
