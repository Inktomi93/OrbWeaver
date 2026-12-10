---
kind: bug
status: open
updated: 2026-12-10
priority: P2
challenge: C
scores: 1,0,1,1,1
area: client
plan: model-facts
---

# The readout names unsent samplers only when the preset sets one

## What

The preset readout's 'this route sends no …' line lists only samplers the preset holds a value for that this route will drop; with none set, no line renders. The D68 comment above it stays true.

## Why

Owner ruling: D68 rejects a 'not honored' list and says no surface lists values the model ignores, so the 5017 line may name only a value the user set, like a turn's drop warning.

## Done when

A CT shows the line absent for a preset that sets neither sampler and present, naming only the set one, for a preset that sets frequency penalty on a route that drops it.

## Evidence

Filled at landing: what ran and where its output is.
