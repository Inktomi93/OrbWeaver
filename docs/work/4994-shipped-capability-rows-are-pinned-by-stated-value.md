---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 3,1,1,2,1
area: inference
plan: model-facts
---

# Shipped capability rows are pinned by stated-value cases

## What

Add stated-value cases for the curated, measured and advertised rows no test reads: Google image ratios, sizes, windows and thinking cells; OpenAI windows, effort sets, prompt-cache cells, verbosity, gpt-oss and gpt-image; DeepSeek Responses and Messages route cells and the direct aliases; Qwen, xAI, open-weights, Meta and Mistral family rows; local-server sampler sets, spans, route defaults and envelopes; embedder rows; logprobs rows; Anthropic agent-sdk rows and clear-at controls; the measured Anthropic sampler exclusivity, local-server silenced-prose rows and router replay rows; and the advertised readers' unreached branches. Each resolves the shipped row through `wireConnection` or `factsOf` and states the expected value.

## Why

The production-side audit found most shipped facts load and fold but no case states their value, so a wrong ratio, effort set, window or sampler span reaches the vendor as a 400 with every test green. Findings are in `reports/test-audit/2026-12-07/` (reports six and seven).

## Done when

Every row the audit lists has a stated-value case or a recorded reason it needs none; each case goes red when its row changes; the weak `authored-row-samplers.int.test.ts` comparison states its knob list.

## Evidence

Filled at landing: what ran and where its output is.
