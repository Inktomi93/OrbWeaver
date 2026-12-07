---
kind: tooling
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,2,0,1,1
area: tests
lane: wt/agent-aa43573a3a44711b3
plan: model-facts
---

# Mutation runs see worker-thread code

## What

Make `pnpm test:mutation` cover modules that run only inside a worker thread, such as `packages/inference/src/backends/local-light/model-cache.ts`, or have it refuse worker-only files by name instead of reporting them as untested.

## Why

Stryker's coverage and active-mutant switch live on the main thread, so every mutant in a worker-only module reads as no coverage; the local-light guard work had to fall back to hand plants.

## Done when

A model-cache mutant run against the kernel harness kills a planted break, or the tool refuses worker-only files by name with the reason.

## Evidence

Filled at landing: what ran and where its output is.
