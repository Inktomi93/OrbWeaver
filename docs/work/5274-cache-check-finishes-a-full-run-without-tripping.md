---
kind: tooling
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 0,1,0,1,1
area: inference
plan: inference-flow
---

# cache:check finishes a full run without tripping the ai-turn rate limit

## What

A `pnpm cache:check` run of more than about seventeen agent-sdk-sized cases errors with the stage's own `rate limit exceeded (ai-turn)`. Pace the probe or raise the bucket for the probe user on the stage only.

## Why

A full run cannot judge every case in one pass, so cache regressions hide behind rate-limit errors. Found by the 0150 lane (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

A full `pnpm cache:check` run judges every case with no rate-limit error, and production rate limits stay unchanged.

## Evidence

Filled at landing: what ran and where its output is.
