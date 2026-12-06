---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# The endpoint inspection passes on an OpenAI reasoning model

## What

The inspection ping sends `maxOutputTokens: 1` with no effort (`packages/inference/src/backends/openai-compat/diagnostics.ts:25,193`). Give the ping a cap and an effort the resolved capability says the model can finish with.

## Why

Live on `gpt-6-luna` at its default effort the ping answers 400 `Could not finish the message because max_tokens or model output limit was reached` (`req_f2c719ad114940f9b439850189fd2f01`), because reasoning spends the one token and the vendor returns no `length` finish. A working connection shows a failed inspection (`docs/law/openai-api-surface.md`).

## Done when

A case runs the inspection against a responder that refuses a reasoning-exhausted cap the way OpenAI does, and the inspection reports ok.

## Evidence

Filled at landing: what ran and where its output is.
