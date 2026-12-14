---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,2,0,0,2
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# Unwired review leads no item covers

## What

The unwired tool review (`reports/code-reviewer/2026-11-28-unwired-review.md`) lists reader findings that no item, commit or branch handles, sorted in `reports/code-reviewer/2026-11-28-review-triage.md`: shapes.ts builds an unescaped RegExp from declaration names, the Trials.snapshots getter has no reader (trial.ts), keyTuples truncates at SPELLING_LIMIT without saying so (union-slots.ts), plus library and name special cases, hardcoded repo paths and per-verb performance hot spots.

## Why

Each lead is a silent miss or a false row in a tool the owner reads verdicts from.

## Done when

Each unhandled triage row is fixed with a red-first case, folded into an open tool item, or closed with evidence that it does not hold; missing-test leads go to the test-foundation plan as one bundle.

## Evidence

Filled at landing: what ran and where its output is.
