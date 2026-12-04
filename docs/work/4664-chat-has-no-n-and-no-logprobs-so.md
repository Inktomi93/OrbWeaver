---
kind: work
status: blocked
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
blocked: wake path packages/inference/src/contract/chat.ts
plan: model-facts
---

# Chat has no `n` and no `logprobs`, so a route that offers them cannot be asked

## What

The chat capability and the request builder carry neither `n` (candidate count) nor `logprobs`/`topLogprobs`, though OpenAI-compatible routes and the SDKs expose both. The shapes catalogue records both as absent rather than refused.

## Why

Both are native, cheap and useful (self-consistency, scoring), and their absence is invisible: a route that supports them is simply never asked. Adding them later is a capability leaf, a request field and a result field — cheaper now, while the fact record and the planners are being shaped.

## Done when

The capability states `n` and the logprob depth a route supports, the builder sends them, the result carries the alternatives or the logprobs, and a case pins a route that takes one of them.

## Evidence

Filled at landing: what ran and where its output is.
