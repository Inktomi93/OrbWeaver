---
kind: tooling
status: open
updated: 2026-12-11
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: test-enforcement
---

# Tests assert behaviour, never a sentence of copy

## What

Owner request as in the sibling capped-reader item (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Add a test lint that refuses a multi-word prose literal as the expected value of `toContain`, `toBe`, `toEqual` or `toHaveText` in `tests/**`, outside the files that own copy; fix each site to assert the structured value or the vocabulary member.

## Why

The owner ruled out copy-string tests, and reviews keep finding them; a copy edit then breaks unrelated suites.

## Done when

- [ ] The rule is on at zero with a rule test, and each former site asserts a structured value.

## Evidence

Filled at landing: what ran and where its output is.
