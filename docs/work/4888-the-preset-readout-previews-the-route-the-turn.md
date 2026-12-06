---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,1
area: preset
plan: model-facts
---

# The preset readout previews the route the turn will choose, not the addressed route

## What

From the preset carriage lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): on an `auto` connection the deck's controls follow the union of offered routes and the selector sends the turn to the route that carries it, but the `preset.resolveEffective` readout still previews the addressed route, whose view has no per-route capabilities.

## Why

The readout can describe a route the turn will not take.

## Done when

The readout names the route the selector would choose for the stated intent and previews that route, with a case for DeepSeek auto with a seed.

## Evidence

Filled at landing: what ran and where its output is.
