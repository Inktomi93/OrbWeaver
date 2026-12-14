---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# An unwired removal trial's verdict says it compiled, not that the removal is safe

## What

The trial verb deletes and typechecks through the TypeScript 7.1 API. Rename its passing verdict so it reads as compile-checked at every reader, with no alias, and state that tests and CI run on the removal commit.

## Why

A passing typecheck shows no static reference is left, not that behaviour survives. Running tests inside the trial would duplicate the removal commit's test run and CI with a second harness that cannot run browser or e2e tests. Readers a typecheck cannot see belong in the scans.

## Done when

The trial's passing verdict and its ledger, report and doc readers use the new name, no reader spells the old one, and the trial suite passes.

## Evidence

Filled at landing: what ran and where its output is.
