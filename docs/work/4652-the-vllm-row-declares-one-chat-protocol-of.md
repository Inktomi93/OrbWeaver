---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: B
scores: 2,2,1,2,1
area: inference
lane: inference-resolution
plan: model-facts
---

# The vLLM row declares one chat protocol of the three its server serves

## What

`packages/contracts/src/inference/builtin-providers.ts`'s vLLM row declares `apis: ["chat-completions"]` while the server's own docs list `/v1/responses` (with cancel and render) and an Anthropic messages API at `/v1/messages`. The DeepSeek row already declares `["chat-completions","responses"]`, so the wire supports it; the vLLM row was not updated. Its non-chat endpoints are modelled as features (`rerankPath`, `tokenizeApi`, sleep/wake), so the row knows how to carry extra routes — it just does not carry the chat ones.

## Why

A vLLM server offers tool calling and reasoning through the Responses protocol; a connection pinned to chat-completions cannot use them even though the same server serves them. The Anthropic format is a second gap that only the routes work (4651) can close, but `responses` is available today.

## Done when

The vLLM row declares `responses` beside `chat-completions`, a case proves a vLLM connection can use the Responses protocol (with its reasoning-stream spelling handled), and the Anthropic `/v1/messages` route is named as owed to the routes change rather than silently missing.

## Evidence

Filled at landing: what ran and where its output is.
