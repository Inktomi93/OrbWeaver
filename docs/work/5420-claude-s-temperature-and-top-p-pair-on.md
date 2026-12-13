---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# Claude's temperature and top_p pair on OpenRouter routes warns like the direct wire

## What

OpenRouter drops top_p upstream for Claude ids on both chat completions and Messages, with no warning: the advertised sampling set replaces the curated exclusive pair, and curated row features fold only pricing. The probe ids are in `docs/law/openrouter-api-surface.md`. Found by the cb-inference lane on 5385.

## Why

A sampler the user set is dropped silently.

## Done when

A Claude id on any OpenRouter route withholds topP beside temperature with the named warning, shown by a case.

## Evidence

Filled at landing: what ran and where its output is.
