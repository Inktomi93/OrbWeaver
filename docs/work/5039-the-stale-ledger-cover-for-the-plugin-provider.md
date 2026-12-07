---
kind: tooling
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
lane: wt/agent-ac85420d12224004a
plan: model-facts
---

# The stale ledger cover for the plugin provider metadata raw field is resolved

## What

Remove or repoint the cover `pluginProviderMetadataSchema.raw` in the unwired ledger, whose home is gone.

## Why

The stale cover turns the ledger-covers-exit tooling suite red on main.

## Done when

`ledger-covers-exit.repo.int.test.ts` is green.

## Evidence

Filled at landing: what ran and where its output is.
