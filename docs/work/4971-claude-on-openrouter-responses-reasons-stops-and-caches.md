---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Claude on OpenRouter Responses reasons, stops and caches as on direct

## What

From the cross-route suite (4961): the OpenRouter Responses route fails any Claude turn that streams `response.reasoning_text` frames (signature `received the frame "response.reasoning_text.delta"`), and the wire capture is lost when the stream throws; it drops a Claude turn's stop sequences; it places no `prompt_cache_breakpoint` though the facts state explicit markers; asking for `debug.echo_upstream_body` there breaks the turn because `response.debug` is unmodelled, and on Messages the echo is never captured.

## Why

Claude on that route fails whenever it thinks, and silently loses stop and caching the facts promise.

## Done when

Each shape is handled or the facts say it is not carried, each with a red-first case, and the suite's gated cases pass without their gates.

## Evidence

Filled at landing: what ran and where its output is.
