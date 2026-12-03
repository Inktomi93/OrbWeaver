---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: C
scores: 1,0,1,1,1
area: inference
lane: inference-window
---

# A llama.cpp context overflow is classified as context overflow

## What

The overflow pattern in `packages/inference/src/backends/http/error-classify.ts` does not match llama.cpp's `exceed_context_size_error` body ("exceeds the available context size"). Match it, preferring the error type field over prose where the body carries one, and scope the match so an echoed user text cannot trip it.

## Why

On llama.cpp the buddy loop ends `provider-failed` instead of compacting, because it compacts only on `context_overflow`, and chat shows the generic invalid-request message. Only Anthropic's wording is tested. Confirmed by evaluating the pattern.

## Done when

A test under `tests/inference/` classifies llama.cpp's recorded overflow body as `context_overflow`, red before the fix.

## Evidence

Filled at landing: what ran and where its output is.
