---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# The OpenRouter list reader uses the shared window caps

## What

The OpenRouter advertised reader repeats `overWindowCaps` inline instead of calling the shared helper (inference full read i3 F9).

## Why

Two copies of one rule drift apart.

## Done when

The reader calls the shared helper, and the OpenRouter catalog suite passes unchanged.

## Evidence

Filled at landing: what ran and where its output is.
