---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# The workbench host ends a run's open command with the run and reads a child's frames with backpressure

## What

`finished` is accepted while a host command is still open and its answer is dropped (`workbench run.ts:195-222`); `js` and `git commit` commands take no abort signal, so an open `git commit` can race the run's final commit. The host writes replies with no backpressure (`sandbox.ts:86-90` ignores `write()` and has no `drain`).

## Why

A misbehaving child can leave work running past its run and grow host memory until the deadline.

## Done when

A run does not finish while a command is open or every open command is aborted first, the final commit waits for any open commit, and replies respect `drain`, each with a red-first case.

## Evidence

Filled at landing: what ran and where its output is.
