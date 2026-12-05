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

# The record keeps an absent-block branch for a per-cell leaf that production can never build

## What

The rebuilt record still handles a generation with no `turns` block, but the fold always restates the kind floor, so production never builds one; the only builder was `factsOf`, now deleted. Find why the branch exists, then close the case with a type or delete it. Source: the 4670 lane report.

## Why

An unreachable branch is a guess about a state nobody can produce, and it hides what the record actually guarantees.

## Done when

The record's types rule out an absent per-cell block, or the branch is deleted with the reason recorded, and `tsc` and the record's tests still pass.

## Evidence

Filled at landing: what ran and where its output is.
