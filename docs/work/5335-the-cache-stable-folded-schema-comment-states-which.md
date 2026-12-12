---
kind: work
status: doing
updated: 2026-12-12
priority: P3
challenge: D
scores: 0,0,0,1,0
area: rpg
lane: wt/agent-ae6be6cc24995591f
plan: inference-flow
---

# The cache-stable folded schema comment states which wires send strict tools

## What

The doc on `cacheStableExtractionRefs` says wire tools are sent without `strict`, but the dedicated round on vLLM sends `strict: true` on every tool. Rewrite it to state which wires send strict tools, citing the test that pins it. Source: `reports/lanes/2026-12-11-rp16-tool-object-root.md` draft 1.

## Why

A comment that contradicts the wire misleads the next author on what is enforced.

## Done when

The comment matches the wire and cites its test.

## Evidence

Filled at landing: what ran and where its output is.
