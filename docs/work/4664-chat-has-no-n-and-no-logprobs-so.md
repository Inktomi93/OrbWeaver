---
kind: work
status: blocked
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
blocked: owner
plan: model-facts
---

# Chat has no `n` and no `logprobs`, so a route that offers them cannot be asked

## What

The chat capability and the request builder carry neither `n` (candidate count) nor `logprobs`/`topLogprobs`, though OpenAI-compatible routes and the SDKs expose both. The shapes catalogue records both as absent rather than refused.

## Why

Both are native, cheap and useful (self-consistency, scoring), and their absence is invisible: a route that supports them is simply never asked. Adding them later is a capability leaf, a request field and a result field — cheaper now, while the fact record and the planners are being shaped. Reviewed when the wake fired: nothing moved — neither the capability nor the request carries `n` or a logprob depth. The old condition was `wake path packages/inference/src/contract/chat.ts`, which is met whenever that file EXISTS, so it was true from the day it was written; the item sits open at the bottom of the plan's order instead of blocked on a condition the grammar cannot express.

## Done when

The capability states `n` and the logprob depth a route supports, the builder sends them, the result carries the alternatives or the logprobs, and a case pins a route that takes one of them.

## Evidence

Filled at landing: what ran and where its output is.
