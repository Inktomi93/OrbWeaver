---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
lane: capability-shapes
plan: model-facts
---

# A row can declare audio or file input that nothing consumes

## What

`packages/contracts/src/inference/capability/generation.ts:378-380` admits `audio` and `file` as declarable input modalities, and no request path routes either one. A model row or plugin manifest can therefore state an input the product cannot use, and the capability surface will present it as accepted.

## Why

A declared capability with no consumer is a promise the app cannot keep. Either the input exists end to end or the schema should refuse it, so the surface never claims it.

## Done when

Either audio and file input are routed end to end (a request that carries one, a wire that sends it), or they are removed from the declarable set and a row that names one fails; the capability surface cannot state an input nothing routes.

## Evidence

Filled at landing: what ran and where its output is.
