---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,2,1,2,1
area: inference
plan: model-facts
---

# Open matrix cells: forced tool, stop, Gemma samplers, GLM limits, MiniMax and Qwen facts

## What

State the vendor value for each still-open P2 matrix cell, each with a cited source and a pinning case: Mythos 5.2 forced tool use (the forced-choice row in `curated/anthropic.ts` names Fable only); `stop` on every Mythos model (the measured pattern in `measured/anthropic.ts` omits Mythos); Gemma 4 samplers on the compat route and native temperature; the GLM 5.4 and 5.3 output limit on OpenRouter and LiteRouter; GLM 5.4 and 5.3 Flash schema output on LiteRouter; MiniMax M4 schema output and reasoning replay; explicit caching on qwen4-max, qwen3.7-plus and qwen3.8-flash; and a live probe of qwen3.8-flash forced choice while thinking on NanoGPT and Grok 4.3 `xhigh` on LiteRouter and NanoGPT. Update each matrix cell to its new mark.

## Why

A reconciliation of every MISSING, WRONG and unprobed matrix cell against the current rows found these still open with no item: a stated stop, sampler or forced tool choice is silently dropped, a limit is overstated, or a supported mode goes unused. The full table is in the scratchpad file `matrix-reconcile.md`.

## Done when

Each cell states the vendor value or is refused with live evidence; each fact is pinned by a case in `tests/inference/resolve/router-model-facts.int.test.ts` or the vendor's matrix-facts suite, proved red on the old row; the matrices mark each cell MATCH or record the evidence; the live probes stay under a dollar.

## Evidence

Filled at landing: what ran and where its output is.
