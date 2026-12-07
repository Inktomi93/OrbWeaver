---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,0
area: inference
plan: model-facts
---

# The preset-dialed RPG state round is confirmed live on DeepSeek

## What

Run one live DeepSeek RPG state round with the preset's effort set to low and to none. Confirm that the round's wire carries the preset's effort, its thinking budget and its output cap, and that a round cut off at its output cap fails visibly.

## Why

The RPG reasoning-params lane built the preset dial with cases that fail on the old code, but its live probe was refused by the permission classifier, so the vendor side was never run.

## Done when

A live run's request and reply show the preset's effort on the round for both settings, and the result is recorded as a Probe row in `docs/law/deepseek-api-surface.md`.

## Evidence

Filled at landing: what ran and where its output is.
