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

The history fit runs on `kit/src/tokens` (QuadChars), a character heuristic that never asks the provider. The one tokenize path we have serves a different purpose: `TOKENIZE_APIS` (`packages/contracts/src/inference/features.ts:133`) exists so a word can become ids for word-keyed logit bias, and `tokenize.ts` caps it at 64 words and 64 characters. Meanwhile the routes we ship can often count a prompt exactly — Anthropic has `POST /v1/messages/count_tokens`, Google has `models/{model}:countTokens`, and vLLM, llama.cpp and koboldcpp all serve `/tokenize`. Nothing asks, and nothing labels the number it uses.

## Why

Context length is the number every refusal and every compaction decision depends on, and it is spent as a guess on routes that would answer exactly. The estimate is acceptable only while it is labelled (A6); today the label exists in the contract and not at the point of use.

## Done when

A route states whether it can count and by which mechanism; a counting planner returns a count with its provenance — measured from the route's own endpoint, estimated by a local encoder, or the QuadChars floor — and names the mechanism in explain; the fit consumes the count rather than the heuristic; an endpoint count is cached by route, model and content so a fit pays no round trip per keystroke; and a case shows a counted route and an uncounted one, the second labelled as estimated.

## Evidence

Filled at landing: what ran and where its output is.
