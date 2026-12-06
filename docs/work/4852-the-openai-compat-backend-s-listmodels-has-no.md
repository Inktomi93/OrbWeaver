---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,0
area: inference
plan: model-facts
---

# The openai-compat backend's listModels has no production caller

## What

The lint lane found that `listModels` on the openai-compat backend has no production caller, the same pattern as the agent-sdk `listModels` it deleted with no-use evidence (deja:46c4a72e-b143-4127-90fd-269d7193fc55). Model lists come from the listing module instead.

## Why

A member with only test callers points at a missing production use or a duplicate.

## Done when

Either the production reader it was built for is wired red-first, or the member is deleted with the no-use evidence (callers, history, string lookups) recorded in the commit.

## Evidence

Filled at landing: what ran and where its output is.
