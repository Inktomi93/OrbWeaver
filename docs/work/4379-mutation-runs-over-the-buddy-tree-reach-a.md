---
kind: tooling
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,2,0,3,1
area: tests
plan: buddy
---

# Mutation runs over the buddy tree reach a verdict

## What

`pnpm test:mutation` over buddy files gives no verdict: Stryker's dry run times out on unrelated timing-bounded buddy cases, so lanes plant survivors by hand.

## Why

Mutation evidence is how the buddy tests prove they catch defects; a tool that cannot finish forces hand-planted mutants.

## Done when

A mutation run over a buddy verb file reaches a verdict under normal box load, with the dry run scoped to the file's own suites.

## Evidence

Filled at landing: what ran and where its output is.
