---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# A lint rule refuses model-id branching in curated helpers

## What

Add a sibling to `orb/closed-model-ids` that refuses an if-chain, `startsWith` or ad-hoc regex on a model id inside the curated capability sources, so a model fact can only enter through a table field.

## Why

Owner rule against model-name branching; nothing checks it today, so it drifts back.

## Done when

The rule is on at zero with no waivers and refuses a planted id branch.

## Evidence

Filled at landing: what ran and where its output is.
