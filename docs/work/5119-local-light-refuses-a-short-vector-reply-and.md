---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,0,0
area: inference
plan: model-facts
---

# Local-light refuses a short vector reply and parses its worker messages

## What

- `packages/inference/src/backends/local-light/tasks.ts:78` `scatter`: refuse a reply with fewer vectors than kept inputs, as the image side does at `:204-210`.
- `packages/inference/src/backends/local-light/worker-cache.ts:158` and `model-worker.ts:97` message handlers: parse the thread message with its schema, or add an `UNSAFE_CAST_HOMES` entry with its reason (`tooling/src/eslint/unsafe-cast.ts`); treat the `(error: Error)` rejection annotations at `scheduled-cache.ts:104,141` the same way.

## Why

A short reply leaves an input with no vector and reads as a blank input; a thread message named as a contract type with no parse is the boundary Spine law 1 requires to be parsed or listed.

## Done when

A model cache returning one vector for two texts fails the embed with a count error; each worker message handler parses or has a homes entry.

## Evidence

Filled at landing: what ran and where its output is.
