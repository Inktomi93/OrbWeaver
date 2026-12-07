---
kind: bug
status: open
updated: 2026-12-07
priority: P1
challenge: B
scores: 2,1,2,1,1
area: inference
plan: model-facts
---

# A Messages turn cut by its output cap inside a tool call fails visibly or continues

## What

From the cross-route suite (4961): an Anthropic Messages stream that stops on `max_tokens` inside a `tool_use` block ends with tool-input deltas and no terminal tool call, and the turn fails with `but no terminal tool-call part`. Seen on Sonnet 5.5 and Sonnet 4.6 direct. Handle the shape: continue the turn, or fail it with a typed cap refusal that names the cut tool call.

## Why

A turn must fail visibly or continue, never stall or fail with a contract-violation message the user cannot act on.

## Done when

A scripted Messages stream cut inside a tool call produces the chosen outcome through the production funnel, and the live suite case passes without its finding gate.

## Evidence

Filled at landing: what ran and where its output is.
