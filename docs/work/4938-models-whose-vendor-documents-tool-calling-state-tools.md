---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Models whose vendor documents tool calling state tools on every route that carries them

## What

Add tools facts for the families and servers that fall through today: `^(x-ai/)?grok` on xAI, `^mistralai/` and the direct Mistral ids, `^(meta-llama/)?llama` from 3.1 on, and the open families served by vLLM, LM Studio and a custom OpenAI-compatible endpoint (Kimi, GLM, MiniMax, Hermes and Mistral checkpoints). Each fact cites the vendor's tool-calling docs or a live probe. For vLLM, which calls tools only when started with auto tool choice, read the server's own signal if it gives one, or state tools from the model family with the parser named in the cite. LM Studio states tools from its model list where the list says so.

## Why

A model with no `generation.tools` fact has its offered tools dropped with `sdk_unsupported_tool`, and a forced or terminal tool turn is refused (`packages/inference/src/plan/tools.ts:178`, `plan/compose.ts:191-204`). The owner saw models that call tools in the vendor's own API run with no tools here. `curated/xai.ts`, `curated/mistral.ts` and `curated/meta.ts` state reasoning only, and the vLLM, LM Studio and custom-endpoint paths state no tools for any model but one measured Qwen checkpoint.

## Done when

A tool turn on Grok, a Mistral model, Llama 3.1 or later, and a Kimi or GLM model on vLLM sends the tools, each pinned by a resolve case through the production funnel. A model the vendor documents without tool calling still drops them with the warning. Each new row carries its cite.

## Evidence

Filled at landing: what ran and where its output is.
