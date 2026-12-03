---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: B
scores: 2,1,1,2,1
area: inference
lane: capability-shapes
plan: model-facts
---

# A sampler-exclusion pair is a plain string tuple, so a typo silently switches it off

## What

`packages/contracts/src/inference/capability/generation.ts:221` types `exclusive` as `[string, string]`. A row that misspells either knob still parses, and the exclusion becomes a runtime no-op — the request then carries a pair the model's row meant to forbid.

## Why

This is the cheapest real defect in the capability surface: the type is the check, and right now it accepts any two strings. A typo in shipped data would change what a request sends with no failure anywhere.

## Done when

`exclusive` is typed to the sampler-knob union on both sides (so a typo fails `tsc`), every shipped row still parses, and a case proves an excluded pair is refused rather than sent.

## Evidence

Filled at landing: what ran and where its output is.
