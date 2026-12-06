---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,2,2,1,1
area: inference
plan: model-facts
---

# NanoGPT samplers follow each model's declared support and a dropped sampler shows

## What

Read `sampling_parameters` (status, supported list, constraints) from the detailed list into the advertised tier, and keep the blanket row only for models whose status is `unknown` (`packages/inference/src/capability/sources/curated/hosted-routers.ts:16-52`, `packages/inference/src/catalog/endpoint.ts:199-235`). Surface the reply's `dropped_sampler_parameters` and `effective_sampler_parameters` (also the `X-NanoGPT-Dropped-Sampler-Parameters` header) as turn warnings; on a stream both ride the final chunk beside `usage`.

## Why

Live on `mistralai/devstral-small-2505`, `mirostat_mode`, `mirostat_tau`, `top_a` and `typical_p` answered 200 and were dropped, while `min_p` and `top_k` were kept; the only signals are the body fields and headers, which we read nowhere. The blanket row offers Mirostat, `top_a` and `typical_p` on every id (`docs/law/nanogpt-api-surface.md`, <https://docs.nano-gpt.com/api-reference/endpoint/chat-completion>).

## Done when

A NanoGPT model whose declaration omits `top_k` offers no Top K, and a turn whose reply names a dropped sampler shows a warning.

## Evidence

Filled at landing: what ran and where its output is.
