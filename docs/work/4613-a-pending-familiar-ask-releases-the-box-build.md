---
kind: decision
status: doing
updated: 2026-12-03
priority: P3
challenge: C
scores: 1,1,1,1,1
area: buddy
lane: buddy-security
plan: buddy
---

# A pending familiar ask releases the box build exclusion

## What

Decide whether a build waiting on `ask_user` keeps the box-wide `buddy-build` exclusion in `packages/server/src/domain/buddy/workload-contributions.ts`, and amend D370 with the ruling. The default is that a waiting ask releases the exclusion and retakes it on answer.

## Why

The ask now waits inside the build, so every other build on the box queues until the user answers, up to the idle ceiling. Raised by the security review of the unpushed range.

## Done when

D370 states the ruling, and if the exclusion is released, a test proves a second build runs while an ask waits.

## Evidence

Filled at landing: what ran and where its output is.
