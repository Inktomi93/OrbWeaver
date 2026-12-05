---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# The settable window and model task options state one fact each

## What

Two shapes from the capability lane: `markSettableWindow` copies the trained maximum into `settable.max` beside the new `context.trained`, so one fact has two homes; and the `coldAs` and `listWhenCold` options on `modelTasks` are optional and apply only under `reach: "held"`, so their meaning depends on another field. Make `settable` read `trained` or replace `settable.max` with it, and make the `modelTasks` options a union over `reach`. Source: `reports/lanes/2026-12-05-capability-facts.md`.

## Why

One home per concept, and an option that means something only under one value of another field belongs to one member of a union, so `tsc` refuses the wrong pairing.

## Done when

No capability carries the trained maximum twice; a `modelTasks` call that passes a held-only option with another reach fails `tsc`, with a type case.

## Evidence

Filled at landing: what ran and where its output is.
