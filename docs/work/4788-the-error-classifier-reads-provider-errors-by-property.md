---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# The error classifier reads provider errors by property name instead of the SDK's error class

## What

`backends/http/error-classify.ts` reads status, body and headers off a thrown value by property name; `@ai-sdk/provider` exports `APICallError` with `isInstance` and typed fields. Read through `APICallError.isInstance` and its fields, keeping our kind table as the only classifier (the doc rules the taxonomy necessary).

## Why

A duck-typed read accepts any object with a `statusCode` and types nothing; the SDK's guard is the typed boundary.

## Done when

`error-classify` narrows with `APICallError.isInstance`, a case shows a non-SDK error with a `statusCode` field is not read as a provider status, and the classification suites pass.

## Evidence

Filled at landing: what ran and where its output is.
