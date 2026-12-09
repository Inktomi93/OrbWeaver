---
kind: bug
status: open
updated: 2026-12-09
priority: P2
challenge: C
scores: 1,1,0,1,0
area: tooling
---

# The resolved-narrowed-by-wire codemod fixtures produce their metrics again

## What

`pnpm test:tools tests/tooling/codemods/fixtures.suite.repo.int.test.ts` fails on clean main for `tooling/src/codemods/resolved-narrowed-by-wire/tests-arm-connection` and `tests-retask`: "Metrics snapshot exists … but codemod produced no metrics". Find why the codemod run emits no metrics (the pinned codemod CLI or the codemod's own metric calls), and fix the codemod or its snapshots, never the suite.

## Why

The tooling suite is red on main, so every final run fails on a codemod nobody is changing.

## Done when

The fixture suite passes on main, and each of the two fixtures goes red if its metric call is removed.

## Evidence

Filled at landing: what ran and where its output is.
