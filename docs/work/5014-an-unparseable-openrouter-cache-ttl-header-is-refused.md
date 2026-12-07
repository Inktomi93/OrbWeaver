---
kind: bug
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a159969a2e6762020
plan: model-facts
---

# An unparseable OpenRouter cache TTL header is refused or dropped, not sent

## What

Decide and pin what happens to a configured `x-openrouter-cache-ttl` header the replay policy cannot parse: today it stays on the wire as typed.

## Why

The policy reads a digit TTL and clamps it, but a malformed value bypasses the clamp and reaches the vendor unchanged; found by the wire-layer test pass.

## Done when

A malformed value is dropped with a warning or refused at save, pinned through `runChatTurn`.

## Evidence

Filled at landing: what ran and where its output is.
