---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: inference-flow
---

# A catalog warm dials only on its own dial

## What

After 5367 a warm receives a `CatalogDial` bound to its own signal, but it can still call `mirrors.sharedDial()` and dial on the shared cancel instead. Make the shared dial unreachable from a warm callback (a type or the `catalog-dial-mint-importers` dependency rule). Source: `reports/lanes/2026-12-12-iw24-inference-wire-p3s.md` leg 4.

## Why

A warm that dials on the shared cancel outlives its own abort.

## Done when

A `.test-d.ts` or dependency-rule case refuses a warm that reaches the shared dial.

## Evidence

Filled at landing: what ran and where its output is.
