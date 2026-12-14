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

Check whether the unwired dead bucket flags a top-level declaration whose initializer has an import-time effect, such as a registry call. If it does, keep such a declaration out of the dead bucket, or report it under its own verdict. Latent: no instance has been seen on the tree.

## Why

Deleting such a declaration compiles clean but drops the registration, and only a test would notice. Finding readers a typecheck cannot see is the scans' job, not the trial's.

## Done when

A planted top-level registration with no other reader is not reported dead, or is reported under a verdict that names its effect, and the case goes red when the check is removed.

## Evidence

Filled at landing: what ran and where its output is.
