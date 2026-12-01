---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: D
scores: 1,0,0,0,0
area: chat
plan: test-foundation
---

# A repeated strike of the same scene announces nothing

## What

memory-strikes.ts announces a strike; no test proves a repeated strike of an already struck scene stays silent, so emitting on every strike leaves every memory test green.

## Why

A silent-repeat rule with no test drifts the first time the strike path changes.

## Done when

A test strikes a scene twice and asserts one announcement, and fails when the repeat emits.

## Evidence

Filled at landing: what ran and where its output is.
