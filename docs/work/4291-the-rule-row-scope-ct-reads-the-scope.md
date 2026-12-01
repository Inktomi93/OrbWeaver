---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,0,2,0
area: automation
plan: unwired-code
---

# The rule row scope CT reads the scope text from the label home, not the function under test

## What

Make `tests/client/features/automation/components/rule-row-scope.ct.tsx` assert the scope line against the rule label home's constants for a chat-scoped and an every-chat rule, instead of calling `ruleScopeLabel`, the function the test covers.

## Why

Review found the CT still passes with the two scope labels swapped, so it cannot catch the defect it names.

## Done when

Swapping the two scope cases in `rule-copy.ts` turns the CT red.

## Evidence

Filled at landing: what ran and where its output is.
