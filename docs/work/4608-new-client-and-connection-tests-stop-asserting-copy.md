---
kind: work
status: doing
updated: 2026-12-03
priority: P2
challenge: C
scores: 1,0,0,1,1
area: tests
lane: test-infra
plan: test-foundation
---

# New client and connection tests stop asserting copy strings

## What

Remove copy assertions from `notification-row-copy.test.ts` and `connection-capability-fact-model.test.ts`, and the copy literals in `connection-explain.ct.tsx`, `den-fires.ct.tsx`, `den-choices.ct.tsx`, `den.ct.tsx` and `buddy-role.int.test.ts`. Import production labels that `utility-preset-select.ct.tsx` and the settings CT restate, moving them to a named constant where production keeps them inline.

## Why

The owner ruled out tests that assert help or copy text. A copied literal also goes vacuous when the copy changes, as the negative literal in the choices CT does.

## Done when

None of the named files asserts a user-facing sentence by literal, every label a test needs is imported from its production home, and the touched suites pass.

## Evidence

Filled at landing: what ran and where its output is.
