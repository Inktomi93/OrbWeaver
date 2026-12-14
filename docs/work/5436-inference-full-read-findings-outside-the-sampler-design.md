---
kind: work
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# Inference full-read findings outside the sampler design

## What

From `reports/scout/2026-12-14-inference-read-i1..i7.md`, the P1 and P2 rows outside the sampler design: vLLM envelope rows replace the native sampler set (i1 F3); `responses.ts` skips the banned-phrase check chat runs (i2 F2); the Ollama native route drops `tool_choice`, `parallel_tool_calls` and `logit_bias` silently (i2 F3); Google's stated sampler spans and output cap skip the shared checks (i3 F3, F4); the stated-on-connection seam and `tasks[0]` readout in roles (i6 F1, F2); hard-coded jina-clip quirks in local-light (i5 F3).

## Why

Each is a silent drop, a fact in two homes, or a model quirk in backend code, which the full read found and the owner wants fixed.

## Done when

Each named row is fixed with a red-first case, or refused with evidence, in a closure table against the seven reports.

## Evidence

Filled at landing: what ran and where its output is.
