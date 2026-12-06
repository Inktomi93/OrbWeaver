---
kind: bug
status: doing
updated: 2026-12-06
priority: P1
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-ad153cda0ec33e682
plan: model-facts
---

# GPT-6.1 Terra tool turns stop answering 400 on Chat

## What

Add `gpt-6.1-terra` to the Chat `requiresReasoningOff` tool row (`packages/inference/src/capability/sources/curated/openai.ts:363`) and give it reasoning, window, input and explicit-cache cells. Its model page states effort `none` to `max` with `medium` as the default, a 1,050,000-token window with 922,000 input and 128,000 output, and text and image input (<https://developers.openai.com/api/docs/models/gpt-6.1-terra>, `docs/law/openai-api-surface.md`). Today the family row gives it `tools.parallel: true` with no strike, and the reasoning row at `curated/openai.ts:332` does not name it.

## Why

Live, a Chat tool turn at effort `low` answers 400 `Function tools with reasoning_effort are not supported for gpt-6.1-terra in /v1/chat/completions` (`req_20cdde8cbf69489cb8577b9943e75d26`). At effort `none` it calls the tool on Chat, and on Responses it calls the tool at `low`. The default effort `medium` reaches the 400, so every tool turn on Terra fails. OpenAI names Terra the replacement for `gpt-5-mini`, which OpenAI is shutting down.

## Done when

A table test resolves Terra's tool, reasoning, window, input and cache cells on both routes. A tool turn at the default effort planned through the real resolve goes to Responses or sends effort `none`, and never reaches the 400.

## Evidence

Filled at landing: what ran and where its output is.
