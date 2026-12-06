---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: B
scores: 2,1,2,1,0
area: inference
plan: model-facts
---

# The OpenRouter Responses route carries the samplers OpenRouter takes

## What

State the sampler carriage of the OpenRouter Responses route (`packages/contracts/src/inference/builtin-providers.ts:78-85`) so `top_k`, `frequency_penalty` and `presence_penalty` ride the body. It inherits `samplerCarriage: "options"` (`packages/contracts/src/inference/features.ts:724`), which carries `temperature` and `top_p` only (`packages/inference/src/plan/sampling.ts:74-82`).

## Why

Live, `/responses` answered 200 to `top_k` and to both penalties, and echoed the penalties; `top_k` was accepted and not echoed, so its effect is unconfirmed. A pinned Responses connection warns `sampling_knob_dropped` on knobs the vendor accepts (`docs/law/openrouter-api-surface.md`).

## Done when

The route states its carriage from the vendor spec, and a wire case shows the three knobs in the Responses body.

## Evidence

Filled at landing: what ran and where its output is.
