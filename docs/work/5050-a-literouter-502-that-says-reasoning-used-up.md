---
kind: bug
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a779a98e24817a69b
plan: model-facts
---

# A LiteRouter 502 that says reasoning used up the output cap is a max_output refusal

## What

Map LiteRouter's 502 whose body says the output token limit was exhausted by model reasoning to a non-retryable `max_output` refusal: a new error spelling member in contracts features, its row on the LiteRouter builtin provider, and the mapping in `openai-compat/server-refusals.ts`.

## Why

The live cross-route run saw LiteRouter wrap a reasoning-exhausted cap as a 502 under load; we retry it until the deadline and end with "backoff aborted", so the user never learns the cap was too small.

## Done when

A `runChatTurn` case on a scripted LiteRouter 502 with that body refuses once as `max_output` with no retry, proved red.

## Evidence

Filled at landing: what ran and where its output is.
