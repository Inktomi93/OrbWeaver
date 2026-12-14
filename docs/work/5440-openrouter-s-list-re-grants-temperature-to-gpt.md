---
kind: bug
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# OpenRouter's list re-grants temperature to GPT-5 ids that refuse it

## What

The GPT-5 family row in `packages/inference/src/capability/sources/curated/openai.ts` states `sampling: {}` from a model-name pattern, and OpenRouter's advertised list replaces it, so a GPT-5 id that refuses temperature is planned with it on OpenRouter. Give the refusal a model-table field and id rows so the cross-route bound covers it.

## Why

Same class as 5420: a refusal stated for a model must hold on every route that serves it.

## Done when

A parity case for `openai/gpt-5` on OpenRouter in the cross-route model-facts suite that 5420 adds is red before and green after.

## Evidence

Filled at landing: what ran and where its output is.
