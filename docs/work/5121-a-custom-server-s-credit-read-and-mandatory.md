---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,2,1,1,0
area: inference
plan: model-facts
---

# A custom server's credit read and mandatory-reasoning refusal follow stated facts

## What

- `packages/inference/src/backends/openai-compat/diagnostics.ts:43` `creditsSchema`: the credit reply shape is OpenRouter's, while `creditsPath` is a fact any connection can state (`packages/client/src/lib/endpoint-feature-leaves.ts:338`). State the reply shape with the path on the row, or offer the path only where the shape is stated.
- `packages/inference/src/backends/openai-compat/reasoning.ts:7` `MANDATORY_REASONING_RE`: first check whether OpenRouter's refusal carries a structured code; read it if so, otherwise prefix-match the vendor's notice on the routes that state it, per the vendor-notice ruling.

## Why

An unknown server gets one vendor's reply shape, and a vendor's error words are matched anywhere in the text on every compatible route; the standard is that an unknown server gets the protocol standard and a notice match is scoped and prefix-only.

## Done when

A custom connection stating a credit path with another body shape either reads its balance through its stated shape or is not offered the read; the mandatory-reasoning cue fires only on routes that state it, through a code or a prefix match.

## Evidence

Filled at landing: what ran and where its output is.
