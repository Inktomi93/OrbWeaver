---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# NanoGPT's parameterised serving tags get facts

## What

NanoGPT's `:<provider>`, `:reasoning-effort/<x>` and `:thinking:<budget>` tags are classed unknown in `serving-tags.ts`, because they take a parameter and cannot be fixed table keys, so those ids get no base facts.

## Why

A user picking such an id loses every model fact and sees only a record warning.

## Done when

Each parameterised tag is classed by its parameter with a law cite, with a case per tag.

## Evidence

Filled at landing: what ran and where its output is.
