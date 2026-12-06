---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# The OpenAI model list leaves out ids that serve no chat turn

## What

Add `catalog.unlisted` rows for the realtime, live, transcription, speech, moderation and audio-only families, as Google does at `packages/inference/src/capability/sources/curated/google.ts:138-176`. Stop the family row (`packages/inference/src/capability/sources/curated/openai.ts:194`) from stating them as generation models, and keep the `-pro` ids off Chat so `gpt-5.5-pro` resolves to Responses only.

## Why

Live on Chat, `gpt-5.5-pro`, `gpt-realtime-2` and `gpt-transcribe` answer 404 `This is not a chat model and thus not supported in the v1/chat/completions endpoint`, and `gpt-audio-mini` answers 400. The classifier reads the 404 as `model_unavailable`, so the user sees "model unavailable" for a model the picker offered (`docs/law/openai-api-surface.md`).

## Done when

A listing case on a recorded OpenAI `/models` answer leaves those ids off with their reasons, and a resolve case shows `gpt-5.5-pro` on Responses only.

## Evidence

Filled at landing: what ran and where its output is.
