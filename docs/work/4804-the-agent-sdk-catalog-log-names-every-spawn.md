---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: D
scores: 1,0,0,1,0
area: inference
plan: model-facts
---

# The agent-sdk catalog log names every spawn as the subscription provider

## What

`packages/inference/src/backends/agent-sdk/index.ts` logs catalog spawns with a fixed `providerId` of `claude-sub`, so a `claude-api` key's spawn is logged under the wrong provider. Log the connection's own provider id. Source: the 4777 security review.

## Why

A log that names the wrong provider sends a debugging owner to the wrong key.

## Done when

A `claude-api` catalog spawn logs `claude-api`, with a case that reads the log entry.

## Evidence

Filled at landing: what ran and where its output is.
