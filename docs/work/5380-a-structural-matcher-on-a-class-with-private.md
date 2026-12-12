---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
plan: typed-enforcers
---

# A structural matcher on a class with private state is refused

## What

`toMatchObject` or `toEqual` on an instance of a class with `#private` fields throws on the private member when it fails, so the test reports a crash instead of the mismatch (seen on a `TurnRoute` case in `reports/code-reviewer/2026-12-12-rb30-review.md` F3). Add a typed lint rule over tests that refuses a structural matcher whose received value's type is a class declaring private fields, and point the author to the class's public reads.

## Why

A test whose failure crashes hides the mismatch it exists to show; minted classes with private state are now common.

## Done when

The rule refuses the planted form, passes a matcher on the public reads, and every site on the tree is fixed at zero.

## Evidence

Filled at landing: what ran and where its output is.
