---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Route prices state a per-request fee, a one-hour cache write and a reasoning rate

## What

From the OpenRouter docs diff (`reports/code-reviewer/2026-12-05-openrouter-docs-diff.md`, deja:46c4a72e-b143-4127-90fd-269d7193fc55): OpenRouter's catalog prices carry `request`, `input_cache_write_1h`, `internal_reasoning` and `web_search`, and `TokenPricing` has no member for them, so a rerank or search row with a per-request fee reads as unpriced and reasoning or one-hour cache writes are billed at the wrong rate.

## Why

Spend is under-reported on every route whose price uses these parts.

## Done when

`TokenPricing` states a per-request fee, a one-hour cache-write rate and a reasoning rate; the OpenRouter catalog decodes them; the spend fold and the estimator price them, with a case per part; old stored prices still parse.

## Evidence

Filled at landing: what ran and where its output is.
