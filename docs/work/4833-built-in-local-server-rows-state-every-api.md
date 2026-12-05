---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,2,1,2,1
area: inference
plan: model-facts
---

# Built-in local server rows state every api the server serves

## What

Owner asked "what other shapes are wrong" (deja:46c4a72e-b143-4127-90fd-269d7193fc55). The vllm, llama-cpp, ollama, lm-studio and koboldcpp rows in `packages/contracts/src/inference/builtin-providers.ts` list chat-completions only (vllm adds responses), while the shape audit found each server documents an anthropic-messages route and most a responses route: vLLM `/v1/messages`, llama.cpp `/v1/messages`, Ollama `/v1/responses` and `/v1/messages`, LM Studio `/v1/responses` and `/v1/messages`, KoboldCpp both. Confirm each from the server's own docs or source, then add the route entries with their api features, and check the anthropic backend dials an endpoint row's base URL.

## Why

Decision 3 lets a connection pin any api its server serves; a row that understates the server hides routes a user can use and keeps the per-route sampler carriage of 4818 unreachable.

## Done when

Each local row lists every api its server documents, each entry cites its source; a connection on each row can pin each listed api and resolves; the anthropic wire sends to a local base URL, with a case.

## Evidence

Filled at landing: what ran and where its output is.
