---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# A response-map row rebuilds each delta whole, so a chat refusal never reaches the refusal tap

## What

On an openai-compat row with a `responseMap`, each delta is rebuilt whole before the raw-chunk tap reads it, so `delta.refusal` is lost there and a refusal reads as an empty answer. Read the refusal before the map, or carry it through the map. Source: lane report `reports/lanes/2026-12-04-wire-silence-refusals.md`.

## Why

The refusal fix covers the default spelling only; a mapped row keeps the silent drop.

## Done when

A case on a row with a `responseMap` streams `delta.refusal` and gets a refusal event, in both packages.

## Evidence

Filled at landing: what ran and where its output is.
