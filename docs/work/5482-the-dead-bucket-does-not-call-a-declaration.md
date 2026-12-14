---
kind: bug
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 1,2,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# The dead bucket does not call a declaration dead when its initializer registers at import time

## What

The unused-effect bucket catches only a top-level variable whose initializer is itself a call, a `new` or an `await`. A registration nested in an object or array literal, a tagged template, a `??` operand, a decorated class or a class static block lands in the dead bucket. Make the load-effect check walk everything a definition evaluates on load, stopping at function bodies and instance initializers, and give class declarations their load effects.

## Why

Deleting such a declaration compiles clean but drops the registration, and only a test would notice. Finding readers a typecheck cannot see is the scans' job, not the trial's.

## Done when

A planted top-level registration with no other reader is not reported dead, or is reported under a verdict that names its effect, and the case goes red when the check is removed.

## Evidence

Filled at landing: what ran and where its output is.
