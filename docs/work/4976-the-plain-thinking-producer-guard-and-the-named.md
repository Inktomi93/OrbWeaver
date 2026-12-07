---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: D
scores: 1,0,0,1,0
area: inference
plan: model-facts
---

# The plain-thinking producer guard and the named tool-choice floor branch have tests that can fail

## What

From the reasoning-carry lane (4966, 4967): mutation leaves survivors on the plain-thinking producer guard and on the `named` branch of the tool-choice floor. Add cases that kill them, or delete a branch no engine fact reaches.

## Why

A guard no test can fail is not proven, and a branch nothing reaches is dead code to figure out, not leave.

## Done when

`pnpm test:mutation` on both reports no survivors, or the unreachable branch is gone.

## Evidence

Filled at landing: what ran and where its output is.
