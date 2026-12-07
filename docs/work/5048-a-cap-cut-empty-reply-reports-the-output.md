---
kind: bug
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a5ad4b532a94a1410
plan: model-facts
---

# A cap-cut empty reply reports the output cap, not an unread wire key

## What

Have the wire witness backstop (`foldWitnesses` in `backends/wire/unmodelled-witness.ts`, called from `raw-tap.ts`) yield to the finish-reason classification, so a reply cut at the output cap with no content surfaces as `max_output`; also read LiteRouter's chat delta `index` key so it is not counted as unmodelled.

## Why

The live cross-route run on kimi-k3.1-pro through LiteRouter (stop-sequence case) cut at the cap while reasoning and was refused as an unread delta key `index`, which every LiteRouter chat delta carries, so every cap-cut empty LiteRouter reply gets the wrong refusal.

## Done when

A `runChatTurn` case on a scripted LiteRouter stream that ends `length` with only reasoning frames reports `max_output`, proved red, and the live cross-route stop-sequence case passes.

## Evidence

Filled at landing: what ran and where its output is.
