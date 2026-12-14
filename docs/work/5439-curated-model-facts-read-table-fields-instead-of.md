---
kind: work
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# Curated model facts read table fields instead of model-name patterns

## What

Closed model sets in the curated sources are still decided by id patterns: the GPT-5 family sampling row and the Responses-only families in `packages/inference/src/capability/sources/curated/openai.ts`, the Gemini line rows in `curated/google.ts`, the grok rows in `curated/xai.ts`, and the prefill, unchecked-generation, Opus 4.8, Opus 5, Opus 4.7, Sonnet 5 and Fable rows in `curated/anthropic.ts`. Each closed set moves to a field on the model table; only family-root patterns remain.

## Why

Owner rule: model facts live in tables, never in model-name regex or if-chains. A closed fact read from a pattern goes stale silently when a new id matches it.

## Done when

Each closed set in those files reads a model-table field, only family-root patterns remain, and the inference capability suites pass with the folded facts unchanged except where a case names the intended change.

## Evidence

Filled at landing: what ran and where its output is.
