---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: D
scores: 0,1,0,0,1
area: inference
lane: wt/agent-a5ad4b532a94a1410
plan: model-facts
---

# The LiteRouter surface doc says usage frames depend on the upstream

## What

Correct `docs/law/literouter-api-surface.md` where it says real streams carry no usage frame: some upstreams (gpt-6-luna:full-context) stream usage.

## Why

The live run saw a usage frame the doc says never arrives.

## Done when

The doc states which upstreams stream usage, citing the live run's evidence.

## Evidence

Filled at landing: what ran and where its output is.
