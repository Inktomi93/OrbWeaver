---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 3,2,0,0,3
area: tests
plan: typed-enforcers
---

# Refuse an empty-equality assertion over a possibly empty filter

## What

The empty-population lint restrictions in `eslint.config.ts` cover `every` and `some` only. An assertion that a filtered list is empty passes when the source list is empty too. The tree already holds that shape across the test packages, never behind a non-empty check, and many of those sources are empty on purpose, so each site needs a judgment: prove the population first, or replace the assertion with a positive control. Sweep the sites package by package, then turn the restriction on.

Codemod: yes for the mechanical shape. `tooling/src/codemods/prove-population` already makes a check prove its population (it wraps an expected receiver in `nonEmpty` and narrows a negated expect's optional link with `present`); extend it to a filtered receiver under an empty-equality assertion, with fixtures for each spelling. A site where the source may legitimately be empty is a review decision listed under skip. Close with the widened rule on at zero.

## Why

The assertion passes vacuously when the recorder never captured anything.

## Done when

Every site either proves its source list non-empty or asserts a positive control, the restriction is on with no baseline or suppression, a plant row is refused, and ESLint over the tests is clean.

## Evidence

Filled at landing: what ran and where its output is.
