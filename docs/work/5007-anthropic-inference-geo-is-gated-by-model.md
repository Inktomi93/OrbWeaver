---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Anthropic inference_geo is gated by model

## What

Gate the `inference_geo` extra per model, the way `fastMode` gates speed in `packages/inference/src/backends/anthropic-messages/extras.ts`, so models before 4.6 drop it with a warning.

## Why

A pre-4.6 turn that sets it is sent anyway and the vendor answers 400.

## Done when

A Haiku 4.5 turn drops it with a named warning and an Opus 4.6 turn sends it, each pinned through `runChatTurn`.

## Evidence

Filled at landing: what ran and where its output is.
