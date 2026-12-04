---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
plan: model-facts
---

# Conversation length is guessed with QuadChars even where the route itself can count it

## What

A per-route token count already exists and the history fit already uses it: `passageCounterFor` lives in `backends/openai-compat/tokens.ts:114` and reaches the fit through `chat/engine/pipeline.ts:912`. The defect is where it lives and what it is keyed on — a **backend** owns the mechanism, and `features.tokenizeApi` (`contracts/src/inference/features.ts:133`) is declared **server-level**, so every route of a server inherits one tokenizer even though the mechanism is the route's. Where no counter exists the fit falls back to QuadChars (`kit/src/tokens`) and nothing labels the number it used.

## Why

Context length is the number every refusal and every compaction decision depends on, and it is spent as a guess on routes that would answer exactly. The estimate is acceptable only while it is labelled (A6); today the label exists in the contract and not at the point of use.

## Done when

The capability states, per **route**, whether it can count and by which mechanism; the counting planner owns the mechanism instead of a backend, returning a count with its provenance — measured from the route's endpoint, estimated by a local encoder, or the QuadChars floor — and naming it in explain; the fit consumes the count; an endpoint count is cached by route, model and content so a fit pays no round trip per keystroke; and a case shows a counted route and an uncounted one, the second labelled as estimated.

## Evidence

Filled at landing: what ran and where its output is.
