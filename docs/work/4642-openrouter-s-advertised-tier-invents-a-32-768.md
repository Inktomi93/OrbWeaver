---
kind: bug
status: doing
updated: 2026-12-03
priority: P1
challenge: A
scores: 2,2,2,3,2
area: inference
lane: fact-bugs
plan: model-facts
---

# OpenRouter's advertised tier invents a 32,768 output cap the catalog never stated

## What

`packages/inference/src/capability/sources/advertised/openrouter.ts:89,124` supplies a 32,768 output cap when OpenRouter's `top_provider.max_completion_tokens` is null, and `capability/synthesize.ts:183` treats any emitted cap as stated. `outputCeilingOf` (`resolve/reads.ts:95`) then clamps a preset's larger Max output, and the fact row reports the number as stated rather than assumed. The sibling `advertised/openai-compat.ts:32-35` already omits an unstated cap.

## Why

A made-up ceiling silently shortens every answer on the route and is presented to the user as reported. It is the exact failure the evidence ladder exists to prevent: a guess wearing a stated fact's clothes.

## Done when

The OpenRouter advertised tier omits the cap when the catalog states none, the fold renders the output leaf as unstated or assumed rather than reported, a preset's larger Max output is not clamped by the invented number, and a case drives a catalog row with a null `max_completion_tokens` and asserts the absence.

## Evidence

Filled at landing: what ran and where its output is.
