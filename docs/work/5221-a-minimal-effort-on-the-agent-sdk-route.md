---
kind: bug
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 0,0,1,0,0
area: inference
plan: model-facts
---

# A minimal effort on the agent-sdk route warns that it rode as low

## What

The agent-sdk speller sends a stated minimal effort as low with no warning, while the Gemini speller names each remapped level with an effort-clamped warning. This is reachable only where the model's row states no levels, because the stated-levels clamp already warns. Add the same named warning, carrying the applied level, when the turn stated the effort.

## Why

The turn changes what the user chose without saying so; the turn's record shows the new level but not why.

## Done when

A reasoning-plan test on an agent-sdk row with no stated levels and effort minimal sends low and carries the effort-clamped warning, red against the current tree. An unstated effort carries none.

## Evidence

Filled at landing: what ran and where its output is.
