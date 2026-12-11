---
kind: tooling
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
plan: model-facts
---

# The remaining rule-scope suites read real paths through the tracked-file check

## What

Five ESLint and Biome scope suites still assert scope on hand-typed real paths: `eslint-policy-configuration`, `eslint-raw-intrinsic-paint`, `eslint-viewer-visibility-parameter`, `native-token-scales` and `eslint-feature-classname`. Route each scope read through the `scopePath` tracked-file check, rename their probes to the probe convention, and extend `orb/closed-union-dispatch` to a run of early `continue` or `break` inside a loop over a closed union.

## Why

A moved real file still leaves a vacuous scope row in those suites, the defect class 5265 closed elsewhere; the loop-exit run is the same silent-default class the rule exists for. From the lt5 lane report (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

Each scope read in those suites fails loudly on a moved file, each suite that stays fast runs in `repo-integrity`, and the loop-exit shape has a rule test red first with lint at zero.

## Evidence

Filled at landing: what ran and where its output is.
