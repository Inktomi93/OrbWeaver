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

# An unwired removal trial says confirmed only after the affected tests pass

## What

The unwired trial verb marks a removal confirmed when the typecheck passes; make it also run the tests that import the changed files and report confirmed only when they pass.

## Why

A removal that typechecks can still break behaviour a test asserts, so a typecheck-only verdict overstates what the trial proved.

## Done when

A trial on a planted removal that typechecks but fails a test reports refuted with the failing test named, and a clean removal still reports confirmed.

## Evidence

Filled at landing: what ran and where its output is.
