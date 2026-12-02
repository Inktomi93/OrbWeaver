---
kind: decision
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,0
area: server
lane: step-limit-kind
plan: buddy
---

# Should a step-limit stop get its own notice kind?

## What

`step-limit` shares `buddy-build-failed` with failing checks and a thrown fault, so per-ending notice copy is structurally impossible without a new notice kind and its mapping. 4549 made the shared kind's words true for all three branches ("stopped at a limit or a fault"), and the step-limit-specific words live in the Den's closing line and the chip.

The precedent for a split exists: `buddy-model-unreachable` is its own kind for a reason the other kinds cannot say. A split would need the notifications type CHECK widened (a migration) and the mapping from build end to notice type.

## Why

A ceiling stop is not a fault, and a shared kind that has to speak for a fault and a bound will always be either vague or wrong for one of them. The cost is a migration and a mapping, so it is the owner's call rather than a lane's.

## Done when

The owner rules: keep the shared kind with words true for every branch, or give `step-limit` its own kind with the migration and mapping, and the ending's copy then says exactly what happened.

## Evidence

Filled at landing: what ran and where its output is.
