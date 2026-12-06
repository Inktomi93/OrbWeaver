---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
plan: model-facts
---

# Local Messages routes state their tool choice and thinking, and declared routes get a capability editor

## What

From the route-scoped declared lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the new anthropic-messages routes on the local server rows in `packages/contracts/src/inference/builtin-providers.ts` state no tool-choice or thinking facts measured against each server; the connection editor has no editor for a declared route entry's capability patch; the Purpose override note's spelling of a declared field is unsettled.

## Why

An unmeasured route fact reads as the protocol default, and a declared field with no editor can only be set by import.

## Done when

Each local Messages route states tool choice and thinking from a measurement or the server's docs, with a case; the connection editor edits a route entry's capability patch; the Purpose note spells the field one way, with its case.

## Evidence

Filled at landing: what ran and where its output is.
