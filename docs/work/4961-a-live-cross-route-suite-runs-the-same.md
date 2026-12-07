---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,2,1
area: inference
plan: model-facts
---

# A live cross-route suite runs the same model on every route we offer and checks our facts against what each route does

## What

Add a live suite under `tests/inference/live/`, gated by `E2E_LIVE`, that takes a few flagship models and runs one small set of turns on every route we offer for each:

- Sonnet 5.5: direct Messages, OpenRouter chat-completions, OpenRouter Responses, OpenRouter Messages, the agent SDK.
- GPT-6.x: Chat and Responses, direct and on OpenRouter.
- Gemini 4: native and compat.
- DeepSeek: chat, beta and the Anthropic route.
- Kimi: OpenRouter, NanoGPT and LiteRouter.
  The turns are: plain text; tools at auto and forced; structured output; thinking at a set effort and off; tools with thinking; structured output with tools; a system row mid-history; a cache write then a read; and a stop sequence. Each case runs the production funnel, then asserts that the request we sent matches the resolved facts for that route and that the vendor accepted it.

## Why

The model matrices recorded facts per route from docs and spot probes, but nothing checks that each route, as we build the request, works end to end. Route-specific gaps (a dropped sampler, a refused forced choice, lost reasoning replay) only show up when the same model is driven down each path.

## Done when

The suite runs green on the probe keys, each route has every turn as its own case, a planted wrong fact turns its case red, and a run's spend stays under a few dollars, with prompts and caps kept minimal.

## Evidence

Filled at landing: what ran and where its output is.
