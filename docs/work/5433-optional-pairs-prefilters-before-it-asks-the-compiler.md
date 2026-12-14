---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,0,1,1,0
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# Optional-pairs prefilters before it asks the compiler

## What

From the unwired full read (g3): `tooling/src/unwired/graph/optional-pairs.ts` asks a contextual type for every object literal before filtering, `deepestAt` and `nameAt` descend per site, and pair loops build record JSON keys.

## Why

Most compiler asks in that scan are discarded after the answer.

## Done when

A Node-side prefilter runs before the batch, descent is pruned, keys are cheap, and rows are unchanged.

## Evidence

Filled at landing: what ran and where its output is.
