---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: model-facts
---

# The OpenRouter dialect literal has one home

## What

`OPENROUTER_DIALECT` is declared in more than one file of `packages/inference/src/`. It names the openai-compat dialect, a different concept from the provider key, so 4796 left it. Give the dialect value one exported home beside the dialect tuple in `@orb/contracts/inference` and import it everywhere. Source: `reports/lanes/2026-12-05-inference-sdk-binding-and-twins.md`.

## Why

One home per concept (`AGENTS.md`); a second copy of a literal is a defect.

## Done when

`rg OPENROUTER_DIALECT packages` shows one declaration and only imports elsewhere; the inference tests pass.

## Evidence

Filled at landing: what ran and where its output is.
