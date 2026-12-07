---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 2,1,1,0,1
area: inference
lane: wt/agent-aee054ad8b9a0c203
plan: model-facts
---

# The inference contract types derive their unions from the contracts vocabulary

## What

- The P3 findings for `packages/inference/src/contract/`, as written, except the side-gen file names, which the contract folds own.
  P3 pointers: reports/inference-crunch/shard-7.md lines 10, 13-18, 20-38, 40

## Why

Several contract fields are typed `string` or re-spell a union that `@orb/contracts` already exports.

## Done when

Each listed field is typed from its contracts union or constant, and the stale cites and stacked doc comments are gone.

## Evidence

Filled at landing: what ran and where its output is.
