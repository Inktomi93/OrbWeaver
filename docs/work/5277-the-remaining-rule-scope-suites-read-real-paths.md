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

Five ESLint and Biome scope suites still assert scope on hand-typed real paths and sit outside `repo-integrity`: `eslint-policy-configuration`, `eslint-raw-intrinsic-paint`, `eslint-viewer-visibility-parameter`, `native-token-scales` and `eslint-feature-classname`. Route each scope read through the `scopePath` tracked-file check, rename their probes to the probe convention, and join the fast ones to `repo-integrity` in `lefthook.yml`; this carries the clauses of 5265 that lane deferred. Close the wl3/lt5 review's rule gaps (`reports/code-reviewer/2026-12-11-wl3-lt5-review.md`): `orb/closed-union-dispatch` misses an early-return run broken by a statement, an early return followed by an if/else, and a run of early `continue` or `break` in a loop over a closed union; the scrub rule in `tooling/src/eslint/inference-http.ts` misses scrubbed text composed or picked by a ternary before it is held in a `const`; the reply-read rule misses `const { body = null } = res`. Restore the assertion in `turn-teaching.suite.int.test.ts` that the Continue code is absent on a plain send.

## Why

A moved real file still leaves a vacuous scope row in those suites, the defect class 5265 closed elsewhere; the loop-exit run is the same silent-default class the rule exists for. From the lt5 lane report (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

Each scope read in those suites fails loudly on a moved file and each fast suite runs in `repo-integrity`; every listed rule shape has a rule test red first with lint at zero; the plain-send test asserts the Continue code is absent.

## Evidence

Filled at landing: what ran and where its output is.
