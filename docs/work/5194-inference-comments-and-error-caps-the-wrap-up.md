---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 0,0,0,1,0
area: inference
plan: model-facts
---

# Inference comments and error caps the wrap-up review found

## What

Fix four findings: `packages/inference/src/contract/chat.ts` near line 496 stacks the new type's doc comment under `GenerationObservationCallback`'s and leaves the callback undocumented; `packages/inference/src/backends/google/refusal.ts` line 156 is a 214-character comment line; the `capped-body.ts` header no longer describes the capture path; `ollama-native.ts` near line 456 caps an error body without the secrets scrub the other backends run.

## Why

The inference wrap-up review (`reports/code-reviewer/2026-12-09-inference-wrapup-batches.md`) found them; the uncrubbed Ollama error body is the one with a behavior effect.

## Done when

Each symbol carries its own doc comment, no comment line in `refusal.ts` exceeds the house width, the `capped-body.ts` header matches its code, and an Ollama error body passes through the same scrub as the other backends, with a test that goes red without it.

## Evidence

Filled at landing: what ran and where its output is.
