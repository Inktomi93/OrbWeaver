---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Claude budget models get the interleaved-thinking header

## What

Send Anthropic's interleaved-thinking beta on a tool turn of a model whose thinking runs on a manual budget, stated as a capability fact on those rows. Evidence: `reports/inference-reasoning-audit/2026-12-08-verified.md`, C9.2, with its probe.

## Why

Without the beta, Haiku 4.5 and the 4.5 family write no thinking between tool calls in a tool loop.

## Done when

A planner case sends the header on a budget-model tool turn and not on an adaptive one, and the cited probe shows thinking between calls.

## Evidence

Filled at landing: what ran and where its output is.
