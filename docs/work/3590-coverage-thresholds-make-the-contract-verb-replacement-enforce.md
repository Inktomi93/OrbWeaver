---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,2,0,1,1
area: tooling
plan: test-enforcement
---

# Coverage thresholds make the contract-verb replacement enforce

## What

`vitestConfig` in `vitest.config.ts` turns on V8 coverage with no thresholds, so the ruling that coverage replaced contract-verb presence asserts nothing. Set thresholds that fail on a domain verb no server test executes, or amend the ruling.

## Why

A verb with no test passes every check while the ruling says it cannot.

## Done when

A verb with no executing server test fails the run, or the ruling states what replaces the check.

## Evidence

Filled at landing: what ran and where its output is.
