---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: test-foundation
---

# The image normaliser's JPEG and WEBP branches have no case

## What

The image normaliser moves into the rebuilt package's media planner with 4738; its JPEG and WEBP conversion branches survive mutation because no case drives them, and main never tested them either. Add a case per branch through the planner's door. Source: the 4738 lane report on the token-count and media planners.

## Why

A format branch nobody drives can break without a red.

## Done when

Each normaliser branch has a case, and the mutation run on the media planner kills its branch mutants.

## Evidence

Filled at landing: what ran and where its output is.
