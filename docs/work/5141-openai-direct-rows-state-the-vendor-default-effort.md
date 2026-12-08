---
kind: bug
status: open
updated: 2026-12-08
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# OpenAI direct rows state the vendor default effort

## What

State the vendor's default effort on the direct OpenAI rows, so a turn whose preset sets no effort is planned as the reasoning turn it is. Evidence: `reports/inference-reasoning-audit/2026-12-08-verified.md`, C9.1.

## Why

A default turn on gpt-5.5 reasons at medium, yet the plan treats it as a turn without reasoning, so no reasoning summary is asked for and the user sees no reasoning.

## Done when

A red-first case: a gpt-5.5 turn with no preset effort carries the reasoning summary request and its stream shows reasoning.

## Evidence

Filled at landing: what ran and where its output is.
