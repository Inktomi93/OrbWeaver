---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a6f5acd1bd010d8eb
plan: model-facts
---

# Catalog store-prefix deletion and a throwing auth-failed hook have cases

## What

Add a `persistence/` suite that reads the catalog snapshot rows `detectStorePrefixes` deletes on a mirror invalidation, and a case where the executor's auth-failed hook throws and the call's own error is unaffected.

## Why

Both run with nothing checking them: the deletion needs a row read only the persistence tier may make, and no door makes the hook throw today.

## Done when

Each has a case proved red against a plant, or is recorded unreachable with the reason.

## Evidence

Filled at landing: what ran and where its output is.
