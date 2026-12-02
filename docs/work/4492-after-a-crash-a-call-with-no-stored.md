---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: A
scores: 1,2,2,2,2
area: server
lane: turn-budget
plan: buddy
---

# After a crash, a call with no stored answer is reported as not run

## What

`packages/server/src/domain/buddy/verbs/loop.ts:307-317` records a call with no stored result as "not run" after a crash or restart, which is more than a SIGKILL can prove: the child may have run, and its side effect may exist. Upstream reports the middle state. Name it what the record can support — interrupted, unknown — so a resumed build does not re-run a command whose effect is already on disk and report it as never having happened.

## Why

Telling a model a command did not run when it may have is how a resumed build duplicates a write or contradicts the workspace it is standing on.

## Done when

The record distinguishes unknown from not-run with its own word, a resumed build reads it as such, and a test drives a killed run and asserts the resumed transcript does not claim the call never ran.

## Evidence

Filled at landing: what ran and where its output is.
