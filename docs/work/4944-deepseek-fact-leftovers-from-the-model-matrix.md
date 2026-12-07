---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# DeepSeek fact leftovers from the model matrix

## What

Set `maxStopSequences: 16` on the chat and Anthropic routes, because 17 stops answer 400. State the Anthropic route's samplers: temperature 0-2 with thinking off, top_p, top_k ignored. State no structured output on the Anthropic route, because `output_config.format` is silently ignored there; ruling: the selector then prefers the chat route for a schema turn. Add chat `json-object`, the 128-token cache block, and the corrected cite for Anthropic `any` under thinking, which now answers 200 and is ignored. Peak and off-peak pricing waits on the price-window mechanism item 4862 builds.

## Why

Gap lines 31-39 of `docs/law/model-matrix-deepseek.md`: one 400 we can send, samplers dropped on a route that takes them, and a structured request silently ignored.

## Done when

A resolve case pins the stop cap and the Anthropic samplers, and a schema turn on a DeepSeek connection goes to the chat route.

## Evidence

Filled at landing: what ran and where its output is.
