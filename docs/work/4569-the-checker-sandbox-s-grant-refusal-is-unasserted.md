---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: mutation-followup
plan: buddy
---

# The checker sandbox's grant refusal is unasserted

## What

Make startSandbox("check") throw SandboxGrantError and assert compileWork answers the stopped refusal (exit 124, `check: refused: ...`) instead of propagating. Survivor sites: packages/workbench/src/check-command.ts:66:45, 67:22.

## Why

Two no-coverage mutants: the catch is the only path that turns a denied checker sandbox into a refusal the model can read, and run.int.test.ts runs on a host where the grant never fails.

## Done when

The two lines are killed; the denied sandbox answers the refusal instead of throwing.

## Evidence

Filled at landing: what ran and where its output is.
