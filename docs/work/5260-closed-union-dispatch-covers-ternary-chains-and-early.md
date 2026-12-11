---
kind: tooling
status: doing
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a27ae22252c572ab4
plan: model-facts
---

# Closed-union dispatch covers ternary chains and early-return sequences

## What

From the rule-hardening lane (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). `orb/closed-union-dispatch` judges if/else-if chains only; extend it to a ternary chain and a run of `if (x === ...) return` statements over a closed literal union of three or more members, each required to end in a `never` sink.

## Why

The same silent default branch the rule exists to stop can sit in either shape.

## Done when

- [ ] Both shapes are refused with rule tests, and the rule stays at zero across inference and contracts/inference.

## Evidence

Filled at landing: what ran and where its output is.
