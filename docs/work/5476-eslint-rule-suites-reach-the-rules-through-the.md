---
kind: tooling
status: open
updated: 2026-12-15
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: test-foundation
---

# eslint rule suites reach the rules through the eslint index, and no eslint export is test-only

## What

16 depcruise:tools edges into tooling/src/eslint (10 from tests/tooling/ui-facts, 2 ui-audit, 2 doc, 2 brand-flow) and 22 knip:tools rows under tooling/src/eslint at d175e26040.

## Why

Spine-Testing §9 tooling scope (5469).

## Done when

No depcruise:tools edge into tooling/src/eslint and no knip:tools row under it; the eslint suites pass.

## Evidence

Filled at landing: what ran and where its output is.
