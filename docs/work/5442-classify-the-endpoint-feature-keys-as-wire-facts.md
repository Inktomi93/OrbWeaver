---
kind: work
status: open
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# Classify the endpoint feature keys as wire facts or model facts

## What

Record, for each `EndpointFeatures` key, whether it is a wire fact of the route or a model fact. Move a model refusal out of route features when a red shows it belongs to the model, starting with `forcedToolRefusedByManualThinking`, `nativeFormatRefusedByPrefill` and `prefillRefusedWhileThinking`.

## Why

A model fact held as a route feature is lost on another route serving that model, the same failure 5420 fixed for samplers.

## Done when

Each key has a recorded classification, and each move lands red-first or records why no red exists.

## Evidence

Filled at landing: what ran and where its output is.
