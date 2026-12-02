---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,1,2,2,2
area: server
lane: turn-budget
plan: buddy
---

# The build's reply reserve ignores the connected model's output cap

## What

Chat reserves room for the reply with `windowInputRoom`, mirroring the reserve from the `max_tokens` it actually sends (`domain/chat/history-budget.ts:61-64,139`). The buddy reserves a flat 15% of the context size (`domain/buddy/contract/loop.ts:120`) and reads the token estimate raw, ignoring `resolveChat().maxOutputTokens` — below about 13.7k tokens that reserve is smaller than the 2,048 default `max_tokens`, so a small-window build can be told it has room it does not have.

## Why

An under-reserve on a small window is a provider rejection or a truncated step, and the number it should use is already resolved one call away.

## Done when

The buddy reserves with the same rule chat uses, derived from the output cap it will actually send, and a test at a small window proves the reserve covers the sent cap; the flat 15% constant is gone.

## Evidence

Filled at landing: what ran and where its output is.
