---
kind: tooling
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: model-facts
---

# A dispatch chain over a closed union ends in a never sink

## What

Owner asked to mine the inference review rounds for repeating patterns (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Add a custom typed rule `orb/closed-union-dispatch`: an if/else-if chain of two or more branches that tests a literal union of three or more members must end in `assertNever` or `satisfies never`, so a new member fails at compile time. Fix the live site `packages/inference/src/plan/reasoning.ts:910`, where a new reasoning mode falls into the last `else` as enabled thinking.

## Why

Eleven confirmed P2 findings across the inference review rounds were closed-union dispatch with a silent default branch (`reports/code-reviewer/2026-12-11-inference-pattern-mining.md`). `switch-exhaustiveness-check` covers switches only.

## Done when

- [ ] The rule is on at zero across `packages/inference/**` and `packages/contracts/src/inference/**`, with rule tests for a refused chain, an admitted sink and a two-member union admitted.
- [ ] The reasoning-mode chain ends in a sink, with a type test that a new mode fails `tsc`.

## Evidence

Filled at landing: what ran and where its output is.
