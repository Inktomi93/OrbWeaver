---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# Torn 2xx reads under translateResponse keep their status

## What

The `translateResponse` readers in `images.ts`, `response-map.ts` and `ollama-native.ts` still throw a raw tear for a 2xx reply that does not declare JSON. Map each through `cutOffReading`, the door the torn-body fix uses for `fetchJson` and `wrapFetch`. Source: `reports/lanes/2026-12-11-ip12-inference-p2s.md` draft 1.

## Why

Same class as the torn 2xx fix: a billed image reply can read as a retryable transport fault and be paid for twice.

## Done when

Each reader maps a torn body through `cutOffReading`; a torn non-JSON-typed 2xx case per reader ends as a final unknown with its status.

## Evidence

Filled at landing: what ran and where its output is.
