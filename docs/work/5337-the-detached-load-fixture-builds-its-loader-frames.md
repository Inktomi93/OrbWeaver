---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: D
scores: 0,0,0,1,0
area: tests
plan: inference-flow
---

# The detached-load fixture builds its loader frames from the production constant

## What

`tests/server/domain/connection/local-light-detached-load.int.test.ts` spells `getModelFile` in its script string. Build its frames from `TRANSFORMERS_LOADER_FRAMES`. Source: `reports/lanes/2026-12-11-rb18-rules-vendor-cites.md` draft 3.

## Why

A copied vendor name drifts from the constant without failing.

## Done when

The fixture imports the frames, and a change to the constant moves the fixture with it.

## Evidence

Filled at landing: what ran and where its output is.
