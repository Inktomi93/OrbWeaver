---
kind: bug
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# OpenRouter Messages route plans no samplers on a cold catalog

## What

With no OpenRouter model list loaded, the floor gives the OpenRouter Messages route an empty sampler set, so a Claude 4.x temperature drops there and auto picks chat-completions instead of the native route D288 prefers.

## Why

A cold catalog changes the planned request and the chosen route for the same model.

## Done when

The route carries a curated or floor sampler set on a cold catalog, or the reason it must not is recorded, with a case in the inference capability suite.

## Evidence

Filled at landing: what ran and where its output is.
