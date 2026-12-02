---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,2
area: server
lane: catalog-roundcap
plan: buddy
---

# A step's round ceiling reuses the build's step cap and nothing tests it

## What

`packages/server/src/domain/buddy/verbs/loop.ts:654` passes `turnLimit: LOOP_STEPS_MAX` — the build's step ceiling — as the ceiling for one step's own tool rounds. On the Agent SDK wire that admits up to 41 turns per step, 1,640 per build, and no case drives either number.

## Why

Two different ceilings sharing one number means changing the build cap silently changes the per-step round budget, and the failure mode (a step looping its own rounds) is invisible until it spends.

## Done when

The per-step round ceiling has its own named constant and derivation, distinct from `LOOP_STEPS_MAX`, and a case drives a step past it and asserts the step stops with a named outcome rather than running to the build cap.

## Evidence

Filled at landing: what ran and where its output is.
