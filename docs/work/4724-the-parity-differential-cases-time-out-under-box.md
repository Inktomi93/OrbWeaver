---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: D
scores: 0,1,0,1,0
area: inference
plan: model-facts
---

# The parity differential cases time out under box load

## What

Two report cases in `tests/inference-next/parity/differential.int.test.ts` take close to the default case budget alone and time out when run beside other suites. Make the cases cheaper (share the observed runs across cases) or give the suite a stated budget with the reason.

## Why

A parity net that flakes under load gets rerun until green, which teaches nobody to trust it.

## Done when

The suite passes run beside a typecheck and a CT run, with no budget raised without a stated reason in the file.

## Evidence

Filled at landing: what ran and where its output is.
