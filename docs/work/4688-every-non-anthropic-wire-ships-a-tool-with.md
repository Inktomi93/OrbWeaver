---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 1,1,2,2,1
area: inference
plan: model-facts
---

# Every non-Anthropic wire ships a tool with its input examples silently dropped

## What

`inputExamples` is authored on a real tool (`packages/contracts/src/rpg/extraction-prompt.ts:373`) and passed into the V4 call (`packages/inference/src/backends/v4/options.ts:48`). Anthropic forwards it natively (`@ai-sdk/anthropic@4.0.85/src/anthropic-prepare-tools.ts:123-136`). `@ai-sdk/openai-compatible@3.0.75` reads it nowhere, and neither does our own writer anywhere under `backends/openai-compat`, so on openai-compat, google, local-light and agent-sdk the tool goes out without examples and without a warning. The SDK ships `addToolInputExamplesMiddleware` for exactly this, serialising the examples into the description and removing the property.

## Why

A dropped input with no warning is the class this plan keeps finding: the caller asked for something, the wire did not carry it, and nothing said so. It is silent in the direction that looks like it worked, because the tool still calls.

## Done when

The examples reach every wire that can carry them — natively where the wire supports the field, and through the description where it does not — and a case inspects the request body on one native wire and one compatible wire. Where a wire genuinely cannot carry them, the refusal is named rather than silent.

## Evidence

Filled at landing: what ran and where its output is.
