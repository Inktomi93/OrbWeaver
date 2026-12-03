---
kind: bug
status: open
updated: 2026-12-03
priority: P2
challenge: B
scores: 1,2,1,2,1
area: inference
plan: model-facts
---

# OpenRouter's measured rows match by model and forget which protocol they measured

## What

The measured OpenRouter rows (`capability/sources/measured/openrouter.ts`) and their lookup (`resolve-task.ts:153-156`) match on `provider` and `model` only. Their own cites say the measurement is the chat-completions route (OR-14: "this route is chat completions"), so a second OpenRouter route — its Messages endpoint, which already behaves differently for Sonnet 5.5 — would inherit a sampler/reasoning measurement taken on chat.

## Why

A measurement is evidence about the route it was taken on. As soon as a router carries more than one route, a model-only match puts another protocol's facts in this protocol's request.

## Done when

Every measured OpenRouter row names the api it measured, the lookup matches on it, and a case pins that a second OpenRouter route does not inherit the chat measurement.

## Evidence

Filled at landing: what ran and where its output is.
