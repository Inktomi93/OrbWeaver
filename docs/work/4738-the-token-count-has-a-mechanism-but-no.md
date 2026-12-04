---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 2,1,1,2,2
area: inference
plan: model-facts
---

# The token count has a mechanism but no planner, and two count-mechanism fields have no reader

## What

Stage 7 of `docs/plans/model-facts/design.md` owes the token-count planner: `plan/tokens.ts` in the rebuilt package, choosing the counting mechanism per route (the route's tokenize endpoint, a local encoder, or the labelled estimate) instead of `passageCounterFor` inside a backend. It absorbs the reader for `fitCountMechanism` (written by the chat engine pipeline) and the explain field `countMechanism`, which nothing reads today, and the duplicate mechanism derivation between `countMechanismOf` and the passage-count branch.

## Why

The mechanism half landed; the planner half has no item, so the design names a stage nobody can pick up, and two written fields have no reader.

## Done when

A pure planner returns the count mechanism per route with every reason it cannot count; the backend no longer owns the choice; one function derives the mechanism; the fit and the explain view read it; each mechanism has a case.

## Evidence

Filled at landing: what ran and where its output is.
