---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,1,2,2,2
area: server
lane: audit2-server
plan: buddy
---

# A hatch fire whose owner lookup misses writes no record, silently

## What

`packages/server/src/domain/buddy/hatch-fire.ts:27-30` writes nothing when its owner lookup misses, and the fire is gone: no record, no refusal, no notice. The independent audit found this alongside the ordering question 4530 answered — 4530 stated why the record lands today (the rule load sits between the emit and the lookup) and proved the shortest path still writes; this is the miss that path never exercises.

## Why

The record exists to explain the one side effect a person cannot infer from the transcript. A miss that writes nothing turns an explainable event into an invisible one, and nothing says it happened.

## Done when

A missed lookup is either impossible by type (the fire carries the owner it needs) or refused by name and counted; a case drives a fire whose lookup misses and asserts the refusal is visible rather than a silent no-op.

## Evidence

Filled at landing: what ran and where its output is.
