---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,3,1
area: inference
plan: model-facts
---

# Measure top-level verbosity acceptance on a plain openai-compatible server

## What

The OpenRouter dialect forwards verbosity through `extraBody` (`packages/inference/src/backends/openai-compat/chat.ts`), and the plain compatible route sends `textVerbosity`, which the SDK writes as the top-level `verbosity` body field (`@ai-sdk/openai-compatible@3.0.75`). Nothing measures whether a plain openai-compatible server honours that field or drops it silently. Run a keyed probe against one server that accepts it (OpenAI proper) and one that drops it, and bank the capture in the vendor's API-surface law doc under `docs/law/`.

## Why

The openai-compat chat wire's sentVerbosity claim in the sampling log line currently rests on 'the SDK writes the field', not 'a server honors it'. The ledger says UNPROVEN; the honest close is a measured capture, not a stronger word.

## Done when

A machine-written capture (status, request body, usage per call) is banked in the vendor law doc, and the `sentVerbosity` note in `packages/inference/src/backends/v4/result.ts` cites it.

## Evidence

Filled at landing: what ran and where its output is.
