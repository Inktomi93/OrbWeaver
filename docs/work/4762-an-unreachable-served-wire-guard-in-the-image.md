---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: model-facts
---

# An unreachable served-wire guard in the image planner is a runtime check, not a type

## What

`requireImagePlan` in the rebuilt package's media planner (landing with 4738) keeps a runtime guard for a served wire that cannot reach it. Close the case with a type so it cannot compile, and delete the guard. Source: the 4738 lane report on the token-count and media planners.

## Why

An impossible case is closed with a type here, never a runtime check.

## Done when

The guard is gone and `tsc` refuses the case it stood for.

## Evidence

Filled at landing: what ran and where its output is.
