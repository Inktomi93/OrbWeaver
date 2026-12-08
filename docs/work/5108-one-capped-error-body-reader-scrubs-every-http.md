---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
plan: model-facts
---

# One capped error-body reader scrubs every HTTP error body

## What

- `packages/inference/src/backends/language-model/fetch.ts` `readCappedStream` and `scrubToLimit`, and `packages/inference/src/backends/http/fetch-json.ts` `readCapped` and `safeErrorBody`: one reader that over-reads, decodes JSON escapes, scrubs, then slices, and carries the tear-down for the reply tap. Both files import it.

## Why

The two copies already differ in the scrub order: the language-model path scrubs and slices undecoded text, so an escaped credential at the cut can survive.

## Done when

A test with a JSON-escaped secret that straddles the display cap passes through both callers with the secret redacted, red first on the language-model path.

## Evidence

Filled at landing: what ran and where its output is.
