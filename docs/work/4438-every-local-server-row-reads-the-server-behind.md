---
kind: bug
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 2,1,1,2,1
area: inference
plan: inference-flow
---

# Every local server row reads the server behind a proxy, not only Custom

## What

Only `custom-openai` declares `detectServer`, so a `vllm`, `llama-cpp`, `koboldcpp`, `ollama` or `lm-studio` row behind llama-swap never probes: the resolver takes the row's own guessed window and facts instead of the model's real server. `vllm` now detects and resolves the engine's 262144-token window and its own structured and tool facts on the box's engine. Teach the remaining local server rows to detect, and prove per row that a llama-swap proxy is named and the model's own server is read at its upstream: its window and its structured/tool abilities, not the row's guess. The facts also include the connection's own sampler envelope (`vllm-xargs` rides as `vllm_xargs`) and its antislop proxy declaration: a local row behind llama-swap must keep sending the extended samplers and the antislop fields the local stack's logits processors and proxy read, exactly as it does directly.

## Why

A local lane fed a guessed window compacts and loops; the server behind the proxy states the truth.

## Done when

Each local server row has a detect-proxy case where llama-swap is named and its upstream's window and provider features (structured decoding, strict tools, prefill) are taken; a connection's declared `samplerEnvelope` and `antislop` survive detection and the body still carries `vllm_xargs` and the antislop fields; the suite and typecheck pass.

## Evidence

Filled at landing: what ran and where its output is.
