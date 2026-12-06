---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
plan: model-facts
---

# The declared price editor states every price part, and a declared rate keeps the curated request fee

## What

From the price parts lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the connection's declared price editor has no field for the per-request fee, the one-hour cache write rate or the reasoning rate `TokenPricing` now carries; declaring any rate drops the curated request fee (`packages/client/src/features/credentials/lib/connection-pricing.ts`), so a reranker with a user-declared price records near zero; an OpenRouter rerank ignores the `usage.cost` the router reports (`packages/inference/src/backends/openai-compat/rerank.ts`).

## Why

A user who states a price should be able to state every part, and a partial declaration should not erase a charge the server makes.

## Done when

The editor edits each price part through the existing fact rows; a declared rate merges over the curated price part by part; a router rerank records the reported cost; each with a red-first case.

## Evidence

Filled at landing: what ran and where its output is.
