---
kind: work
status: doing
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: server-facts
plan: inference-flow
---

# LM Studio detection needs a probe that identifies the server

## What

Every local server row now reads the model's own server behind llama-swap except `lm-studio`: no probe in `packages/inference/src/catalog/detect.ts` identifies it, so its row keeps whatever window and features it guessed. LM Studio answers `/api/v0/models` with per-model `max_context_length` and `capabilities`, so a probe over a recorded body can name it and read the real window and abilities, and the row joins `detectServer` like `llama-cpp`, `koboldcpp`, `ollama` and `vllm`.

## Why

Flagged by the 4438 lane: the row is the last local server that cannot be detected through a proxy, so a person behind llama-swap with LM Studio upstream gets a guessed window.

## Done when

A recorded `/api/v0/models` body identifies `lm-studio` in a detect-proxy case; the row declares `detectServer`; through a llama-swap proxy the upstream's window and features are taken rather than the row's guess; the suite and typecheck pass.

## Evidence

Filled at landing: what ran and where its output is.
