---
kind: tooling
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,2,0,1,1
area: tooling
plan: test-enforcement
---

# Test lints catch helper-derived expectations and re-implemented production logic

## What

`orb/no-subject-derived-expected` (the "What is enforced" section of `tests/support/README.md`, `rules` in `eslint.config.ts`) lets `staged-turn-notices.ct.tsx` pass although its expected text comes from the production `warningNotice` helper, which the CT imports and calls — the rule does not follow the indirection. And nothing catches re-implemented logic: `gaveUpPick` rebuilds the give-up ranking inside `route-choice.int.test.ts`, and `axisCarriedLines` restates carried-line construction beside the carriage shape (`axisCarriedLines` in `readout-parts.tsx`). Both shipped green past every lint.

## Why

Both classes reached the build reviews by hand after every pass ran; one rule stops short of its own example and the other class has no rule at all, so each future batch pays the same human catch. Tool work goes to opus-builder per the bridge.

## Done when

(a) `orb/no-subject-derived-expected` reaches subject-derived expected values through helpers: it fires on `staged-turn-notices.ct.tsx`'s `warningNotice` derivation, or a planted case records why that helper escape stays legal. (b) A rule or a filed impossibility catches re-implemented logic: it fires on a `gaveUpPick`-shaped copy, or records per copy why it escapes. Plant cases sit beside `eslint-test-expected.test.ts`.

## Evidence

Filled at landing: what ran and where its output is.
