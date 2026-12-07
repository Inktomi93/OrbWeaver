---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,2,1
area: inference
lane: wt/agent-a159969a2e6762020
plan: model-facts
---

# Embedding wire input, decode and cost outcomes have stated-value cases

## What

Cover `backends/wire/embedding-input.ts`, `embedding-decode.ts` and `embedding-cost.ts`: the prompt scaffolds, width refusal and MRL cut, base64 decode and misaligned refusal, and every cost branch including the estimated total and the fee without units. First check whether the embeddings suites outside the coverage scope already assert them.

## Why

The scoped coverage run marked these unexecuted; the scope left out the embeddings and stats suites, so some may already be covered there. A wrong scaffold, cut or cost lands in stored vectors and spend. Report five in `reports/test-audit/2026-12-07/`.

## Done when

Each outcome names the case that asserts it, existing or new, with a stated value, and each new case is proved red against a planted break.

## Evidence

Filled at landing: what ran and where its output is.
