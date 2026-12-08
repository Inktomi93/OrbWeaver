---
kind: bug
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# A max effort rides as the top level a router lists

## What

On OpenRouter, send `max` as the highest level the router lists for the model instead of `{enabled: true}`. Evidence: `reports/inference-reasoning-audit/2026-12-08-verified.md`, the xAI and DeepSeek sections.

## Why

OpenRouter Grok 4.7 and DeepSeek V4 turns asking `max` send `{enabled: true}`, which runs at the router's default level.

## Done when

A planner case for Grok 4.7 and DeepSeek V4 on OpenRouter sends the router's top level for `max`.

## Evidence

Filled at landing: what ran and where its output is.
