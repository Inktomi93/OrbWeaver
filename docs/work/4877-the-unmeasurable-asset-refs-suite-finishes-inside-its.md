---
kind: tooling
status: open
updated: 2026-12-06
priority: P3
challenge: D
scores: 0,0,0,1,0
area: tests
plan: model-facts
---

# The unmeasurable asset-refs suite finishes inside its budget under load

## What

From the cast-rule review (deja:46c4a72e-b143-4127-90fd-269d7193fc55): `tests/server/domain/assets/persistence/unmeasurable-asset-refs.int.test.ts` cases take 4.4 to 6.6 s against a 5 s budget and time out under box load on unchanged code.

## Why

A case that times out on unchanged code reads as a red and costs a rerun on every merge.

## Done when

The suite is tagged with the slow kind from `tooling/src/floor/testing/test-kinds.ts` or made faster, and passes under load.

## Evidence

Filled at landing: what ran and where its output is.
