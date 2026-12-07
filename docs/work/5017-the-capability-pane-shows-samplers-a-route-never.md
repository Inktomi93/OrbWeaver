---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: client
plan: model-facts
---

# The capability pane shows samplers a route never sends

## What

Show the `unsentSamplers` fact in the connection capability pane, beside the sampler facts it narrows.

## Why

A route can now state samplers its SDK drops, but the pane reads only the sampler set, so the user cannot see why a stated penalty is warned as dropped; found by the train review.

## Done when

The pane names each unsent sampler for a route that states one, covered by the capability-pane CT.

## Evidence

Filled at landing: what ran and where its output is.
