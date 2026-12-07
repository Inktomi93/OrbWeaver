---
kind: bug
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a6f5acd1bd010d8eb
plan: model-facts
---

# The OpenAI-compatible body sends a non-image media part as its real kind

## What

Fix the local `mediaPart` in `openai-compat/body.ts`, which sends any part that is not an image as `video_url`.

## Why

An audio or file part reaching that body would be spelled as video; no producer reaches it today, so it is latent.

## Done when

Each media kind the body takes is spelled as its own part, pinned through `runChatTurn`, red on the current code.

## Evidence

Filled at landing: what ran and where its output is.
