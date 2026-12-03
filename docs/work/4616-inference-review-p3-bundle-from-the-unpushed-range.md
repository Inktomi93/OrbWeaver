---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
lane: inference-window
---

# Inference review P3 bundle from the unpushed range

## What

In inference: log the child's stderr tail for an agent-sdk run that ends with no result frame; record `catalog-miss` only on wires that read a model list; split the JSDoc close from its declaration in `error-classify.ts`; add kills for the explain trace's non-window facts and the echo gate predicate in `v4/fetch.ts`; make `fetchProxyLane` read a window when a lane sends both fields null.

## Why

Findings from the inference slice review of the unpushed range, including surviving mutants. None blocks.

## Done when

Each site is fixed or proved as reported, `pnpm test:mutation` kills the named survivors, and the touched suites pass.

## Evidence

Filled at landing: what ran and where its output is.
