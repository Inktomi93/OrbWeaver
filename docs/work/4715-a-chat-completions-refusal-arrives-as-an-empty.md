---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# A chat-completions refusal arrives as an empty answer

## What

The OpenAI row's chat route runs through `@ai-sdk/openai-compatible`, whose chunk schema ignores `delta.refusal`, so a vendor refusal returns an empty reply with finish `stop`. The Responses route fails `response.refusal.*` frames as `invalid` instead of a refusal. Map both to a refusal event and refuse an unknown delta key. Review: `reports/code-reviewer/2026-12-04-model-facts-wire.md` P2-2 and P3-6.

## Why

A refused turn reads as an empty success, which is the silent drop the plan exists to delete.

## Done when

A `delta.refusal` produces a refusal event on the openai-compatible and openrouter dialects, a Responses refusal frame produces a refusal, and an unknown delta key is witnessed with an `unmodelled_wire_field` warning naming the key and route while the turn completes; each has a case.

## Evidence

Filled at landing: what ran and where its output is.
