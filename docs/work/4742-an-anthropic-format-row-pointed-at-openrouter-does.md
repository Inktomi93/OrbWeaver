---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# An Anthropic-format row pointed at OpenRouter does not carry the response cache

## What

The rebuilt package now carries `responseCache` on an OpenRouter-dialect `/responses` row through OpenRouter's replay header, but OpenRouter's replay also covers `/messages`, and an `anthropic-messages` row can point at OpenRouter. Carry it there too, or cite why not, in the chat request witness table. Source: lane report `reports/lanes/2026-12-04-chat-request-witness.md`.

## Why

A drop where the route has a channel breaks the owner's carry-where-a-channel-exists rule.

## Done when

An `anthropic-messages` row on OpenRouter sends the replay header and reads the result back, with a case, or the witness row cites the source showing no channel.

## Evidence

Filled at landing: what ran and where its output is.
