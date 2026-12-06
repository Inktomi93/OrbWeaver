---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 1,2,1,1,1
area: inference
plan: model-facts
---

# A curated row can state that a forced tool choice needs reasoning off

## What

Let a curated capability row state the forced-tool-needs-reasoning-off rule per model, as a generation tools cell or a fold the route features read, so Kimi K2.6, Qwen and other open families send a forced or named choice with thinking off instead of always downgrading to auto.

## Why

Only a route's `features` carries `forcedToolNeedsReasoningOff` today, and the fold never reads a curated row's `features`, so a per-model rule can only be stated as "forced refused", which costs a forced call the model could make with thinking off.

## Done when

A Kimi K2.6 named-choice turn with thinking off sends the named choice, and with thinking on downgrades to auto with the warning, pinned by resolve cases.

## Evidence

Filled at landing: what ran and where its output is.
