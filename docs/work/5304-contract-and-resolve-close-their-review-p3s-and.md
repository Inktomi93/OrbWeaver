---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# Contract and resolve close their review P3s and lockstep hazards

## What

Every P3 finding and lockstep hazard in `reports/code-reviewer/2026-12-11-inference-read-5-contract-resolve.md`: the hand-written `isPlainSampler` predicate in `resolve/effective-knobs.ts` that lets a new knob pass `tsc` and throw at run time, the contract barrel re-exporting port shapes against Tier-3b §6, loose log shapes, the binding-hop law drift, the copied not-found text, the duplicated embed dtype default, and the hand lists it names; plus suspicion S1, one bad local-light row failing the whole model-roles readout.

## Why

A knob added to the table compiles clean and breaks every preset's effective read.

## Done when

Each finding in that report is fixed or ruled with a reason here, and adding a sampler knob without its plain-sampler entry fails `tsc`.

## Evidence

Filled at landing: what ran and where its output is.
