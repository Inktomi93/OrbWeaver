---
kind: tooling
status: open
updated: 2026-12-11
priority: P2
challenge: A
scores: 3,2,2,2,2
area: tooling
plan: model-facts
---

# A literal equal to a closed inference vocabulary member imports the member

## What

Owner request as in the sibling capped-reader item (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Build a type-aware custom ESLint rule beside `tooling/src/eslint/closed-vocabulary.ts`: a string literal equal to a member of a registered closed tuple (wires, warning codes, wire body keys) outside that tuple's home must import the member. The registry names each tuple and its home.

## Why

Bare spellings of wires, warning codes and body keys like `reasoning_content` appeared dozens of times across the four sweep reports; a renamed member then drifts silently.

## Done when

- [ ] The rule and its registry exist, with rule tests for a refused literal, an admitted import and the home file admitted.
- [ ] It is on at zero across `packages/inference/**` and `packages/contracts/src/inference/**`, every site fixed by codemod or hand, no baseline.
- [ ] The report lists each registered tuple and any literal kept as a different concept, with its reason.

## Evidence

Filled at landing: what ran and where its output is.
